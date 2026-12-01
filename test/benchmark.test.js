import assert from "node:assert/strict";
import test from "node:test";
import worker from "../public/_worker.js";
import { benchmarkModel, benchmarkURL, canBenchmark } from "../public/benchmark.js";

const model = {
  id: "example/chat:free", source: "openrouter", comparable: true, free: true,
  inputs: ["text"], outputs: ["text"]
};
const key = "benchmark-test-key";
const event = value => `data: ${JSON.stringify(value)}\r\n\r\n`;
const text = content => event({ choices: [{ delta: { content } }] });
const finish = event({ choices: [{ finish_reason: "stop" }] });
const done = "data: [DONE]\r\n\r\n";

function stream(parts) {
  return new Response(new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    }
  }), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

test("uses the exact free model and measures visible text, token rate and stream end separately", async () => {
  const timestamps = [100, 140, 190, 200, 350, 355, 360, 400];
  const result = await benchmarkModel(model, key, {
    now: () => timestamps.shift(),
    fetcher(url, options) {
      assert.equal(url, benchmarkURL);
      assert.equal(options.headers.Authorization, "Bearer " + key);
      assert.equal(options.redirect, "error");
      assert.equal(options.credentials, "omit");
      const request = JSON.parse(options.body);
      assert.equal(request.model, "example/chat:free");
      assert.equal(request.stream, true);
      assert.equal(request.stream_options.include_usage, true);
      assert.deepEqual(request.provider.max_price, { prompt: 0, completion: 0, request: 0 });
      assert.equal(request.provider.allow_fallbacks, false);
      assert.equal(request.messages.length, 1);
      assert.match(request.messages[0].content, /bicycle/);
      const first = text("A bicycle");
      return stream([
        ": OpenRouter is processing\r\n\r\n" + event({ choices: [{ delta: { reasoning: "Reasoning" } }] }),
        first.slice(0, -3), first.slice(-3), text(" balances"), finish,
        event({ provider: "Example Provider", usage: { completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 4 }, cost: 0 } }),
        done
      ]);
    }
  });
  assert.deepEqual(result, { firstTokenMs: 100, totalMs: 300, tokensPerSecond: 16000 / 300, outputTokens: 16, provider: "Example Provider" });
});

test("measures end-to-end token rate for buffered text and keeps latencies if token usage is missing", async () => {
  const timestamps = [0, 3208, 3317];
  const single = await benchmarkModel(model, key, {
    now: () => timestamps.shift(),
    fetcher: () => stream([text("One") + text(" burst"), finish + event({ usage: { completion_tokens: 86 } }) + done])
  });
  const noUsage = await benchmarkModel(model, key, { fetcher: () => stream([text("a"), text("b"), finish, done]) });
  assert.equal(single.outputTokens, 86);
  assert.equal(single.tokensPerSecond.toFixed(1), "25.9");
  assert.equal(single.firstTokenMs, 3208);
  assert.equal(single.totalMs, 3317);
  assert.equal(noUsage.tokensPerSecond, null);
  assert.equal(noUsage.outputTokens, null);
  for (const result of [single, noUsage]) assert.ok(result.totalMs >= result.firstTokenMs);
});

test("rejects paid variants, routers and incompatible providers before making a request", async () => {
  for (const invalid of [{ id: "example/chat" }, { id: "openrouter/free" }, { id: "example/chat:free:extended" },
    { source: "vercel" }, { free: false }, { inputs: ["audio"] }, { outputs: ["image"] }]) {
    const unsupported = { ...model, ...invalid };
    assert.equal(canBenchmark(unsupported), false);
    await assert.rejects(benchmarkModel(unsupported, key, { fetcher: () => assert.fail("Unexpected provider request") }), /free benchmark route/);
  }
});

test("reports rate limits and incomplete, empty or charged streams without returning metrics", async () => {
  await assert.rejects(benchmarkModel(model, key, { fetcher: () => new Response(null, { status: 429 }) }), { status: 429, stopGateway: false });
  await assert.rejects(benchmarkModel(model, key, { fetcher: () => stream([text("partial"), finish]) }), /before the response completed/);
  await assert.rejects(benchmarkModel(model, key, { fetcher: () => stream([finish, done]) }), /returned no text/);
  await assert.rejects(benchmarkModel(model, key, {
    fetcher: () => stream([text("partial"), event({ error: { code: 502, message: "private upstream text" } })])
  }), /stopped the stream with an error/);
  await assert.rejects(benchmarkModel(model, key, {
    fetcher: () => stream([text("a"), finish, event({ usage: { cost: 0.01 } }), done])
  }), /reported a cost/);
});

test("only stops a gateway for account failures or known account-wide OpenRouter limits", async () => {
  const body = limit_source => ({ error: { code: 429, metadata: { limit_source } } });
  for (const [source, stopGateway] of [
    ["upstream_provider_shared_pool", false],
    ["openrouter_free_tier_daily", true],
    ["openrouter_free_tier_per_minute", true],
    [null, false]
  ]) {
    await assert.rejects(benchmarkModel(model, key, {
      fetcher: () => Response.json(body(source), { status: 429 })
    }), { status: 429, stopGateway });
    await assert.rejects(benchmarkModel(model, key, {
      fetcher: () => stream([event(body(source))])
    }), { status: 429, stopGateway });
  }
  await assert.rejects(benchmarkModel(model, key, {
    fetcher: () => new Response(null, { status: 401 })
  }), { status: 401, stopGateway: true });
});

const vercelModel = { ...model, id: "reflection/beam-free", source: "vercel" };
const vercelKey = "vck_test-key";
const vercelCatalog = (id, pricing) => Response.json({ data: [{ id, type: "language", pricing }] });

function vercelRequest(id, options = {}) {
  const url = "https://example.test/api/benchmark/vercel";
  const headers = {
    Origin: new URL(url).origin,
    "Content-Type": "application/json",
    Authorization: "Bearer " + vercelKey,
    ...options.headers
  };
  const body = options.body ?? JSON.stringify({ model: id });
  return worker.fetch(new Request(url, { method: "POST", headers, body }), {});
}

test("checks current zero pricing and pins each Vercel benchmark to its verified provider", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/v1/models")) return vercelCatalog(calls.modelId, { input: "0", output: "0" });
    return stream([
      event({ type: "response.output_item.added", item: { type: "reasoning" } }),
      event({ type: "response.output_text.delta", delta: "A bicycle" }),
      event({ type: "response.completed", response: { usage: { output_tokens: 20, output_tokens_details: { reasoning_tokens: 4 } } } })
    ]);
  });
  for (const [id, slug, provider] of [
    ["reflection/beam-free", "reflection", "Reflection"],
    ["nvidia/nemotron-3.5-lightning-free", "nvidia", "NVIDIA"]
  ]) {
    calls.length = 0;
    calls.modelId = id;
    const response = await vercelRequest(id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.match(response.headers.get("Server-Timing"), /^benchmark-price;dur=\d+(?:\.\d+)?$/);
    assert.deepEqual(calls.map(call => call.url), [
      "https://ai-gateway.vercel.sh/v1/models",
      "https://ai-gateway.vercel.sh/v1/responses"
    ]);
    assert.equal(calls[0].options.headers.Authorization, undefined);
    assert.equal(calls[0].options.cache, "no-store");
    assert.equal(calls[1].options.headers.Authorization, "Bearer " + vercelKey);
    assert.equal(calls[1].options.redirect, "manual");
    const payload = JSON.parse(calls[1].options.body);
    assert.equal(payload.model, id);
    assert.equal(payload.stream, true);
    assert.equal(payload.max_output_tokens, 512);
    assert.match(payload.input, /bicycle/);
    assert.deepEqual(payload.providerOptions, { gateway: { only: [slug] } });

    const timestamps = [100, 150, 225, 525];
    response.headers.set("Server-Timing", "benchmark-price;dur=25");
    const result = await benchmarkModel({ ...vercelModel, id }, vercelKey, {
      now: () => timestamps.shift(),
      fetcher(url, options) {
        assert.equal(url, "/api/benchmark/vercel");
        assert.deepEqual(JSON.parse(options.body), { model: id });
        return response;
      }
    });
    assert.deepEqual(result, { firstTokenMs: 100, totalMs: 400, tokensPerSecond: 40, outputTokens: 16, provider });
  }
});

test("blocks Vercel inference when the exact free variant or its zero price cannot be confirmed", async t => {
  assert.equal(canBenchmark({ ...vercelModel, id: "reflection/beam" }), false);
  assert.equal(canBenchmark({ ...vercelModel, id: "humansand/ampersand-v0.1" }), false);
  await assert.rejects(benchmarkModel(vercelModel, "sk-or-test", { fetcher: () => assert.fail("Wrong gateway key") }), /Vercel AI Gateway API key/);
  let reply;
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(url);
    return reply;
  });
  assert.equal((await vercelRequest(vercelModel.id, { headers: { Origin: "https://other.test" } })).status, 403);
  assert.equal((await vercelRequest(vercelModel.id, { body: JSON.stringify({ model: vercelModel.id, input: "Custom prompt" }) })).status, 404);
  assert.equal((await vercelRequest("reflection/beam")).status, 404);
  assert.deepEqual(urls, []);
  for (const response of [
    vercelCatalog(vercelModel.id, { input: "0", output: "0.01" }),
    vercelCatalog(vercelModel.id, { input: "0", output: "0", varies_by_provider: true }),
    vercelCatalog(vercelModel.id, { input: "0", output: "0", request: "0.01" }),
    vercelCatalog("reflection/beam", { input: "0", output: "0" }),
    new Response(null, { status: 503 })
  ]) {
    reply = response;
    urls.length = 0;
    await assert.rejects(benchmarkModel(vercelModel, vercelKey, {
      fetcher: () => vercelRequest(vercelModel.id)
    }), /did not confirm a zero price/);
    assert.deepEqual(urls, ["https://ai-gateway.vercel.sh/v1/models"]);
  }
});
