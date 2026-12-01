import { catalogSources, identifyModels, normalizeOffers, normalizeDiscovery, validModelId } from "../lib/catalog.js";
import { discoveryFilter, hubNextCursor, hubQuery, validCursor } from "../lib/discovery.js";
import languageEvidence from "../lib/language-evidence.json" with { type: "json" };
import { normalizeModelEvidence, taskEvidenceSources } from "../lib/task-evidence.js";
import { supportedEvidenceTopics } from "./task-evidence.js";
import { benchmarkPrompt, benchmarkURL, readJSON, vercelBenchmarkPath, vercelFreeRoute } from "./benchmark.js";
const vercelCatalogURL = catalogSources.find(source => source.id === "vercel").url;
const security = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff"
};

function json(value, status = 200, headers = {}) {
  return Response.json(value, {
    status,
    headers: { ...security, "Cache-Control": "no-store", ...headers }
  });
}

async function getText(url, limit, options) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
    ...options
  });
  if (!response.ok || !response.body) throw new Error("Provider request failed");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Provider response too large");
      }
      body += decoder.decode(value, { stream: true });
    }
    return {
      body: body + decoder.decode(),
      linkHeader: response.headers.get("Link")
    };
  } finally {
    reader.releaseLock();
  }
}

async function getJSON(url, limit, options) {
  const response = await getText(url, limit, options);
  return { ...response, body: JSON.parse(response.body) };
}

async function taskEvidence(params) {
  const topic = params.get("topic");
  if (!Object.hasOwn(taskEvidenceSources, topic)) return json({ error: "Unknown benchmark topic." }, 400);
  const source = taskEvidenceSources[topic];
  try {
    const { body } = await getText(source.url, source.maxBytes, {
      headers: { Accept: "text/plain" }, signal: AbortSignal.timeout(6000)
    });
    const data = source.normalize(body);
    return json({ data, checkedAt: new Date().toISOString() }, 200, { "Cache-Control": "public, max-age=300" });
  } catch {
    return json({ error: "Published benchmark evidence is unavailable right now." }, 502);
  }
}

async function modelEvidence(params) {
  const id = params.get("id");
  const topic = params.get("topic");
  if (!validModelId(id) || id.includes(":") || !supportedEvidenceTopics.has(topic)) {
    return json({ error: "Expected a model repository and benchmark topic." }, 400);
  }
  const url = new URL("https://huggingface.co/api/models/" + id);
  for (const field of ["evalResults", "cardData", "sha"]) url.searchParams.append("expand[]", field);
  try {
    const { body } = await getJSON(url, 512 * 1024, { signal: AbortSignal.timeout(6000) });
    const data = normalizeModelEvidence(body, id, topic);
    const sha = /^[a-f0-9]{40}$/i.test(body.sha) ? body.sha : null;
    return json({ data, sha }, 200, { "Cache-Control": "public, max-age=300" });
  } catch {
    return json({ error: "This model's online evaluation data could not be loaded." }, 502);
  }
}

async function vercelBenchmark(request, origin) {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { Allow: "POST" });
  if (request.headers.get("Origin") !== origin && request.headers.get("Sec-Fetch-Site") !== "same-origin") {
    return json({ error: "Start the benchmark from this site." }, 403);
  }
  const authorization = request.headers.get("Authorization") ?? "";
  if (!/^Bearer (?!sk-or-)[A-Za-z0-9_-]{1,200}$/.test(authorization)) {
    return json({ error: "A Vercel AI Gateway key is required." }, 401);
  }
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!request.body || !/^application\/json(?:;|$)/i.test(contentType)) return json({ error: "Expected a model ID." }, 400);
  let modelId;
  try {
    const data = await readJSON(request.body, 1024);
    if (Object.keys(data).length === 1) modelId = data.model;
  } catch {
    return json({ error: "Expected a model ID." }, 400);
  }
  const route = vercelFreeRoute(modelId);
  if (!route) return json({ error: "This model has no supported Vercel free route." }, 404);

  const checkingAt = performance.now();
  try {
    const { body } = await getJSON(vercelCatalogURL, 2 * 1024 * 1024, { cache: "no-store" });
    const entry = body.data.find(row => row?.id === modelId);
    const rates = entry?.pricing;
    const isZero = value => value === 0 || (typeof value === "string" && /^0(?:\.0+)?$/.test(value));
    if (entry?.type !== "language" || !isZero(rates?.input) || !isZero(rates?.output) ||
        !Object.entries(rates).every(([key, value]) => key === "varies_by_provider" ? value === false : isZero(value))) {
      return json({ error: "The route's current price could not be confirmed as zero." }, 412);
    }
  } catch {
    return json({ error: "The route's current price could not be confirmed as zero." }, 412);
  }
  const priceCheckMs = performance.now() - checkingAt;
  try {
    const response = await fetch("https://ai-gateway.vercel.sh/v1/responses", {
      method: "POST",
      headers: { Authorization: authorization, "Content-Type": "application/json", Accept: "text/event-stream" },
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ model: modelId, input: benchmarkPrompt, stream: true, max_output_tokens: 512,
        providerOptions: { gateway: { only: [route.slug] } } })
    });
    if (!response.ok || !response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get("Content-Type") ?? "")) {
      if (response.body) void response.body.cancel().catch(() => {});
      return json({ error: "Vercel AI Gateway could not start the benchmark." }, response.status >= 400 ? response.status : 502);
    }
    return new Response(response.body, { headers: { ...security, "Cache-Control": "no-store",
      "Content-Type": "text/event-stream", "Server-Timing": `benchmark-price;dur=${priceCheckMs.toFixed(2)}` } });
  } catch {
    return json({ error: "Vercel AI Gateway could not be reached." }, 502);
  }
}

async function catalog() {
  const results = await Promise.allSettled(catalogSources.map(async source => {
    const { body } = await getJSON(source.url, 5 * 1024 * 1024);
    if (!Array.isArray(body?.data)) throw new Error("Unexpected catalog response");
    const checkedAt = new Date().toISOString();
    const offers = normalizeOffers(source.id, body.data, checkedAt);
    if (!offers.length) throw new Error("Empty catalog");
    return { offers, checkedAt };
  }));

  const offers = [];
  const sources = results.map((result, index) => {
    const { id, name } = catalogSources[index];
    if (result.status === "rejected") return { id, name, status: "unavailable" };
    offers.push(...result.value.offers);
    return { id, name, status: "ok", checkedAt: result.value.checkedAt, count: result.value.offers.length };
  });
  if (!offers.length) return json({ error: "The model catalogs are unavailable right now. Try again shortly.", sources }, 502);
  const data = identifyModels(offers).map(offer => {
    const evidence = offer.hubId ? languageEvidence.data[offer.hubId.toLowerCase()] : null;
    if (!evidence) return offer;
    return { ...offer, languages: evidence.languages, languageEvidence: {
      id: evidence.id, sha: evidence.sha, checkedAt: languageEvidence.checkedAt
    } };
  });
  const modelCount = new Set(data.map(offer => offer.modelKey)).size;
  return json({ source: "Provider catalogs", sources, fetchedAt: new Date().toISOString(), modelCount, data });
}

async function niche(params) {
  const rawQuery = params.get("query") ?? "";
  if (rawQuery.length > 120 || /[\p{Cc}\p{Cf}]/u.test(rawQuery)) {
    return json({ error: "Enter a search term between 2 and 100 characters." }, 400);
  }
  const query = rawQuery.normalize("NFKC").trim();
  if (query.length < 2 || query.length > 100) {
    return json({ error: "Enter a search term between 2 and 100 characters." }, 400);
  }
  const lanes = [{ key: "name", filter: { search: query } }];
  const tag = discoveryFilter(query);
  if (tag) lanes.push({ key: "tag", filter: tag });

  const nameCursor = params.get("nameCursor");
  const tagCursor = params.get("tagCursor");
  if ((nameCursor !== null && !validCursor(nameCursor)) ||
      (tagCursor !== null && (!tag || !validCursor(tagCursor)))) {
    return json({ error: "Search again to start a fresh results page." }, 400);
  }
  const cursors = { name: nameCursor, tag: tagCursor };
  const more = nameCursor !== null || tagCursor !== null;
  const current = lanes.filter(lane => !more || cursors[lane.key]);
  const results = await Promise.allSettled(current.map(async ({ key, filter }) => {
    const response = await getJSON(hubQuery(filter, undefined, cursors[key]), 1024 * 1024);
    if (!Array.isArray(response.body)) throw new Error("Unexpected discovery response");
    return { key, rows: response.body, cursor: hubNextCursor(response.linkHeader) };
  }));
  const pages = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
  if (!pages.length) throw new Error("Hub search unavailable");
  const next = {};
  pages.forEach(page => { if (page.cursor) next[page.key] = page.cursor; });
  const data = normalizeDiscovery(pages.flatMap(page => page.rows));
  return json({
    source: "Hugging Face Hub", fetchedAt: new Date().toISOString(), data, next,
    partial: pages.length < results.length
  });
}

export default {
  async fetch(request, env) {
    const { origin, pathname, searchParams } = new URL(request.url);
    if (pathname === "/_worker.js" || pathname.startsWith("/_worker.js/")) {
      return json({ error: "Not found." }, 404);
    }
    if (pathname !== "/api" && !pathname.startsWith("/api/")) {
      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(security)) headers.set(key, value);
      if (headers.get("Content-Type")?.includes("text/html")) {
        headers.set("Content-Security-Policy", security["Content-Security-Policy"].replace(
          "connect-src 'self';", "connect-src 'self' " + benchmarkURL + ";"
        ));
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    if (pathname === vercelBenchmarkPath) return await vercelBenchmark(request, origin);
    if (request.method !== "GET") {
      return json({ error: "Method not allowed." }, 405, { Allow: "GET" });
    }
    if (pathname === "/api/status") return json({ ok: true, version: "1.0" });
    try {
      if (pathname === "/api/catalog") return await catalog();
      if (pathname === "/api/task-evidence") return await taskEvidence(searchParams);
      if (pathname === "/api/model-evidence") return await modelEvidence(searchParams);
      if (pathname === "/api/niche") return await niche(searchParams);
      return json({ error: "Unknown API endpoint." }, 404);
    } catch {
      const provider = pathname === "/api/catalog" ? "The model catalogs" : "Hugging Face";
      return json({ error: provider + " could not be reached. Try again shortly." }, 502);
    }
  }
};
