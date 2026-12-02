export const catalogSources = Object.freeze([
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1/models?output_modalities=all" },
  { id: "vercel", name: "Vercel AI Gateway", url: "https://ai-gateway.vercel.sh/v1/models" },
  { id: "huggingface-inference", name: "Hugging Face Inference", url: "https://router.huggingface.co/v1/models" }
]);

const slugPattern = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:-]+$/;
const orAliases = new Set(["free", "auto", "auto-code", "auto-beta", "fusion", "pareto-code", "bodybuilder"]);
const tokenRateFields = new Set(["input", "output", "prompt", "completion", "request"]);

export function validModelId(value) {
  return typeof value === "string" && value.length <= 180 && slugPattern.test(value) &&
    value.split("/").every(part => part !== "." && part !== "..");
}

function amount(value) {
  if (typeof value === "string" && !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000000 ? parsed : null;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function list(value) {
  return Array.isArray(value) ? value.filter(item => typeof item === "string" && item.length <= 80).slice(0, 50) : [];
}

function text(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 160) : fallback;
}

function expiry(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return null;
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : null;
}

function nonempty(value) {
  return Array.isArray(value) ? value.length > 0 : Boolean(value && typeof value === "object" && Object.keys(value).length);
}

function price(pricing, inputKey, outputKey, scale, variable) {
  const input = amount(pricing?.[inputKey]);
  const output = amount(pricing?.[outputKey]);
  const request = Object.hasOwn(pricing ?? {}, "request") ? amount(pricing.request) : 0;
  const priceKind = variable ? "variable" : [input, output, request].includes(null) ? "unknown" : "published";
  const otherFees = Object.entries(pricing ?? {}).some(([key, value]) => {
    if (tokenRateFields.has(key) || key === "discount") return false;
    return amount(value) > 0 || nonempty(value);
  });
  return {
    input: input === null ? null : input / scale,
    output: output === null ? null : output / scale,
    request, priceKind,
    free: priceKind === "published" && input === 0 && output === 0 && request === 0 && !otherFees
  };
}

function offer(row, source, provider, rates, checkedAt, details) {
  const description = typeof row.description === "string"
    ? row.description.trim().split(/\r?\n\s*\r?\n/, 1)[0].replace(/\s+/g, " ")
    : "";
  const excerpt = description.length > 240 ? description.slice(0, 240).replace(/\s+\S*$/, "") + "…" : description;
  return {
    id: row.id,
    name: text(row.name, row.id),
    source, provider, checkedAt,
    ...(excerpt ? { description: excerpt } : {}),
    ...rates,
    ...details
  };
}

function openRouter(rows, checkedAt) {
  return rows.flatMap(row => {
    if (!validModelId(row?.id)) return [];
    const expiresAt = expiry(row.expiration_date);
    if (expiresAt !== null && expiresAt <= Date.parse(checkedAt)) return [];
    const pricing = row.pricing;
    const modelSlug = row.id.replace(/:free$/, "");
    const hubId = validModelId(row.hugging_face_id) ? row.hugging_face_id : null;
    const outputs = list(row.architecture?.output_modalities);
    const endpoints = list(row.endpoints);
    const reasoningRate = amount(pricing?.internal_reasoning);
    const outputIncludesReasoning = reasoningRate > 0 && reasoningRate === amount(pricing?.completion);
    const variable = nonempty(pricing?.overrides) ||
      (row.reasoning?.mandatory === true && reasoningRate > 0 && !outputIncludesReasoning);
    const codeVideoElo = Array.isArray(row.benchmarks?.design_arena)
      ? row.benchmarks.design_arena.find(result => result?.arena === "agents" && result.category === "codetovideo" &&
        Number.isFinite(result.elo) && result.elo > 0 && result.elo <= 10000)?.elo
      : undefined;
    return [offer(row, "openrouter", "OpenRouter", price(pricing, "prompt", "completion", 1, variable), checkedAt, {
      modelSlug, hubId, version: validModelId(row.canonical_slug) ? row.canonical_slug : row.id,
      ...(outputIncludesReasoning ? { outputIncludesReasoning } : {}),
      ...(codeVideoElo === undefined ? {} : { codeVideoElo }),
      quoteScope: "Top provider rate",
      context: positiveInteger(row.top_provider?.context_length) ?? positiveInteger(row.context_length),
      maxOutput: positiveInteger(row.top_provider?.max_completion_tokens),
      inputs: list(row.architecture?.input_modalities), outputs,
      parameters: list(row.supported_parameters),
      moderated: typeof row.top_provider?.is_moderated === "boolean" ? row.top_provider.is_moderated : null,
      comparable: outputs.includes("text") && (!endpoints.length || endpoints.includes("/api/v1/chat/completions")) &&
        !(modelSlug.startsWith("openrouter/") && orAliases.has(modelSlug.substring(11))),
      expiresAt
    })];
  });
}

function vercel(rows, checkedAt) {
  return rows.flatMap(row => {
    if (!validModelId(row?.id)) return [];
    const pricing = row.pricing;
    const variable = pricing?.varies_by_provider === true || ["input_tiers", "output_tiers", "regional", "fast", "service_tiers",
      "peak_pricing"].some(key => nonempty(pricing?.[key]));
    const batch = row.id.endsWith("-batch");
    return [offer(row, "vercel", "Vercel AI Gateway", price(pricing, "input", "output", 1, variable), checkedAt, {
      modelSlug: row.id, version: row.id, quoteScope: batch ? "Batch rate" : "Gateway rate",
      context: positiveInteger(row.context_window), maxOutput: positiveInteger(row.max_tokens),
      inputs: list(row.modalities?.input), outputs: list(row.modalities?.output),
      parameters: list(row.supported_parameters), moderated: null, comparable: row.type === "language" && !batch
    })];
  });
}

function huggingFace(rows, checkedAt) {
  return rows.flatMap(row => {
    if (!validModelId(row?.id) || !Array.isArray(row.providers)) return [];
    return row.providers.flatMap(endpoint => {
      if (endpoint?.status !== "live" || typeof endpoint.provider !== "string" ||
          !/^[a-z0-9-]{1,50}$/.test(endpoint.provider)) return [];
      const inputs = list(row.architecture?.input_modalities);
      const outputs = list(row.architecture?.output_modalities);
      const provider = text(endpoint.provider_name, endpoint.provider);
      const rates = price(endpoint.pricing, "input", "output", 1000000, false);
      if (rates.input === 0 && rates.output === 0 && endpoint.is_free !== true) {
        rates.priceKind = "variable";
        rates.free = false;
      }
      return [offer({ id: row.id + ":" + endpoint.provider, name: row.name ?? row.id.split("/")[1] },
        "huggingface-inference", "Hugging Face · " + provider, rates, checkedAt, {
          modelSlug: row.id, hubId: row.id, version: row.id, quoteScope: "Provider rate",
          context: positiveInteger(endpoint.context_length), maxOutput: positiveInteger(endpoint.max_completion_tokens),
          inputs, outputs, parameters: [
            ...(endpoint.supports_structured_output === true ? ["structured_outputs"] : []),
            ...(endpoint.supports_tools === true ? ["tools"] : [])
          ],
          moderated: null, comparable: outputs.includes("text"),
          firstTokenMs: amount(endpoint.first_token_latency_ms) || null,
          throughput: amount(endpoint.throughput) || null
        })];
    });
  });
}

const normalizers = new Map([["openrouter", openRouter], ["vercel", vercel], ["huggingface-inference", huggingFace]]);

export function normalizeOffers(source, rows, checkedAt = new Date().toISOString()) {
  const offers = normalizers.get(source)(rows, checkedAt);
  return Array.from(new Map(offers.map(model => [model.id, model])).values());
}

export function identifyModels(offers) {
  const hubIds = new Map();
  for (const offer of offers) {
    if (!offer.hubId) continue;
    const key = offer.modelSlug.toLowerCase();
    const hub = offer.hubId.toLowerCase();
    if (!hubIds.has(key)) hubIds.set(key, hub);
    else if (hubIds.get(key) !== hub) hubIds.set(key, null);
  }
  return offers.map(offer => {
    const slug = offer.modelSlug.toLowerCase();
    const hubId = offer.hubId ?? hubIds.get(slug) ?? null;
    return { ...offer, hubId, modelKey: hubId ? "hub:" + hubId.toLowerCase() : "slug:" + slug };
  });
}

export function normalizeDiscovery(rows) {
  const results = new Map();
  for (const row of rows) {
    if (!validModelId(row?.id) || row.private === true) continue;
    results.set(row.id.toLowerCase(), {
      id: row.id,
      task: text(row.pipeline_tag, null),
      downloads: Number.isSafeInteger(row.downloads) && row.downloads >= 0 ? row.downloads : null,
      gated: row.gated === true || row.gated === "auto" || row.gated === "manual"
    });
  }
  return Array.from(results.values());
}
