export const benchmarkURL = "https://openrouter.ai/api/v1/chat/completions";
export const vercelBenchmarkPath = "/api/benchmark/vercel";
export const benchmarkGateways = Object.freeze({ openrouter: "OpenRouter", vercel: "Vercel AI Gateway" });

// Each ID is a dedicated free variant with one documented upstream provider.
const vercelFreeModels = new Map([
  ["reflection/beam-free", { slug: "reflection", name: "Reflection" }],
  ["nvidia/nemotron-3.5-lightning-free", { slug: "nvidia", name: "NVIDIA" }]
]);

export const benchmarkPrompt = "In about 80 words, explain how a bicycle stays upright while moving. Write one plain-text paragraph.";
const freeModelId = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*:free$/;

class BenchmarkError extends Error {
  constructor(message, status, stopGateway = status === 401 || status === 402) {
    super(message);
    this.status = status;
    this.stopGateway = stopGateway;
  }
}

function providerError(source, status, fallback, limitSource) {
  const name = benchmarkGateways[source];
  if (status === 429 && source === "openrouter") {
    if (limitSource === "openrouter_free_tier_daily" || limitSource === "openrouter_free_tier_per_minute") {
      return new BenchmarkError("This account reached OpenRouter’s free request limit. Try again after it resets.", status, true);
    }
    if (limitSource === "upstream_provider_shared_pool") {
      return new BenchmarkError("The provider for this model is rate limited. Try this model again later.", status);
    }
  }
  const message = {
    401: `${name} rejected the API key.`,
    402: `${name} declined the request on this account.`,
    403: `${name} denied access to this route.`,
    404: "This free route is unavailable right now.",
    412: source === "vercel" ? "Vercel’s current catalog did not confirm a zero price for this route." : null,
    429: `${name} or its provider reached a rate limit. Try again later.`
  }[status];
  return new BenchmarkError(message ?? fallback, status);
}

export function vercelFreeRoute(id) {
  return vercelFreeModels.get(id);
}

export function canBenchmark(model) {
  if (model.free !== true || model.comparable !== true || !model.inputs?.includes("text") || !model.outputs?.includes("text")) return false;
  if (model.source === "vercel") return vercelFreeModels.has(model.id);
  return model.source === "openrouter" && typeof model.id === "string" && model.id.length <= 180 &&
    freeModelId.test(model.id) && !model.id.startsWith("openrouter/");
}

async function* readChunks(body, limit) {
  const reader = body.getReader();
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      bytes += value.byteLength;
      if (bytes > limit) throw new BenchmarkError("The provider sent more data than the benchmark accepts.");
      yield value;
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function* readEvents(body, now) {
  const decoder = new TextDecoder();
  let buffer = "";
  let data = [];
  for await (const value of readChunks(body, 256 * 1024)) {
    const received = now();
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      if (line === "" && data.length) {
        const event = data.join("\n");
        data = [];
        yield { event, received };
      }
    }
  }
}

export async function readJSON(body, limit) {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of readChunks(body, limit)) text += decoder.decode(chunk, { stream: true });
  return JSON.parse(text + decoder.decode());
}

async function responseError(response, source) {
  let limitSource;
  if (source === "openrouter" && response.body && response.status === 429 && /^application\/json(?:;|$)/i.test(response.headers.get("Content-Type") ?? "")) {
    try {
      const data = await readJSON(response.body, 16 * 1024);
      limitSource = data?.error?.metadata?.limit_source;
    } catch {
      // An unreadable error body still leaves the HTTP status available.
    }
  } else if (response.body) {
    void response.body.cancel().catch(() => {});
  }
  return providerError(source, response.status, `${benchmarkGateways[source]} did not return a streaming response.`, limitSource);
}

function countOutputTokens(completion, reportedReasoning, sawReasoning) {
  const reasoning = reportedReasoning ?? (sawReasoning ? null : 0);
  if (!Number.isSafeInteger(completion) || !Number.isSafeInteger(reasoning) ||
      reasoning < 0 || completion <= reasoning) return null;
  return completion - reasoning;
}

function benchmarkResult(first, started, ended, outputTokens, provider) {
  if (first === undefined) throw new BenchmarkError("The model returned no text for the sample prompt.");
  const totalMs = Math.max(0, ended - started);
  const tokensPerSecond = outputTokens !== null && totalMs > 0 ? outputTokens * 1000 / totalMs : null;
  return { firstTokenMs: Math.max(0, first - started), totalMs, tokensPerSecond, outputTokens, provider };
}

async function measureOpenRouter(body, started, now) {
  let first;
  let usage;
  let provider;
  let sawReasoning = false;
  let finished = false;
  for await (const { event, received } of readEvents(body, now)) {
    if (event === "[DONE]") {
      if (!finished) break;
      if (usage?.cost > 0) throw new BenchmarkError("OpenRouter reported a cost for this route.");
      const tokens = countOutputTokens(usage?.completion_tokens, usage?.completion_tokens_details?.reasoning_tokens, sawReasoning);
      return benchmarkResult(first, started, received, tokens, provider);
    }
    const chunk = JSON.parse(event);
    const choice = chunk.choices?.[0];
    if (chunk.error || choice?.finish_reason === "error") {
      const status = Number(chunk.error?.code);
      throw providerError("openrouter", status, "The provider stopped the stream with an error.", chunk.error?.metadata?.limit_source);
    }
    if (choice?.finish_reason === "stop" || choice?.finish_reason === "length") finished = true;
    const delta = choice?.delta;
    if (delta?.reasoning || delta?.reasoning_details?.length || delta?.reasoning_content) sawReasoning = true;
    if (typeof delta?.content === "string" && delta.content.length) {
      first ??= received;
    }
    if (chunk.usage) usage = chunk.usage;
    if (typeof chunk.provider === "string" && chunk.provider.trim()) provider = chunk.provider.slice(0, 80);
  }
  throw new BenchmarkError("The provider stream ended before the response completed.");
}

async function measureVercel(body, started, now, provider) {
  let first;
  let sawReasoning = false;
  for await (const { event, received } of readEvents(body, now)) {
    if (event === "[DONE]") break;
    const chunk = JSON.parse(event);
    if (chunk.type === "response.output_text.delta" && typeof chunk.delta === "string" && chunk.delta.length) first ??= received;
    if (chunk.type === "response.output_item.added" && chunk.item?.type === "reasoning") sawReasoning = true;
    const reachedLimit = chunk.type === "response.incomplete" && chunk.response?.incomplete_details?.reason === "max_output_tokens";
    if (chunk.type === "response.completed" || reachedLimit) {
      const usage = chunk.response?.usage;
      const tokens = countOutputTokens(usage?.output_tokens, usage?.output_tokens_details?.reasoning_tokens, sawReasoning);
      return benchmarkResult(first, started, received, tokens, provider);
    }
    if (["error", "response.failed", "response.incomplete"].includes(chunk.type)) {
      throw new BenchmarkError("Vercel AI Gateway stopped the stream before the response completed.");
    }
  }
  throw new BenchmarkError("The provider stream ended before the response completed.");
}

export async function benchmarkModel(model, key, { signal, fetcher = fetch, now = () => performance.now() } = {}) {
  if (!canBenchmark(model)) throw new BenchmarkError("This recommendation has no supported free benchmark route.");
  const { source } = model;
  const name = benchmarkGateways[source];
  const route = source === "vercel" ? vercelFreeRoute(model.id) : null;
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(key) ||
      (route ? key.startsWith("sk-or-") : key.startsWith("vck_"))) {
    throw new BenchmarkError(`Enter a valid ${name} API key.`, 401);
  }
  const seconds = route ? 45 : 30;
  const timeout = AbortSignal.timeout(seconds * 1000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const body = route ? { model: model.id } : {
      model: model.id,
      messages: [{ role: "user", content: benchmarkPrompt }],
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: 512,
      provider: { max_price: { prompt: 0, completion: 0, request: 0 }, allow_fallbacks: false }
    };
    const started = now();
    const response = await fetcher(route ? vercelBenchmarkPath : benchmarkURL, {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "text/event-stream" },
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: requestSignal,
      body: JSON.stringify(body)
    });
    if (!response.ok || !response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get("Content-Type") ?? "")) {
      throw await responseError(response, source);
    }
    if (route) {
      const priceCheck = /^benchmark-price;dur=(\d+(?:\.\d+)?)$/.exec(response.headers.get("Server-Timing") ?? "");
      return await measureVercel(response.body, started + Number(priceCheck?.[1] ?? 0), now, route.name);
    }
    return await measureOpenRouter(response.body, started, now);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout.aborted) throw new BenchmarkError(`The benchmark timed out after ${seconds} seconds.`);
    if (error instanceof BenchmarkError) throw error;
    throw new BenchmarkError(`Could not read the stream from ${name}. Try again shortly.`);
  }
}
