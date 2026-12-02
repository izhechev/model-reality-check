import assert from "node:assert/strict";
import test from "node:test";
import { estimate, rankModels } from "../public/comparison.js";
import { analyzeTask } from "../public/task-matcher.js";
import { taskEvidenceKey, taskEvidenceTopic } from "../public/task-evidence.js";
import { normalizeOffers } from "../lib/catalog.js";
import { normalizeModelEvidence, taskEvidenceSources } from "../lib/task-evidence.js";
import worker from "../public/_worker.js";

const options = { inputTokens: 1000, outputTokens: 500, priority: "cost", freeOnly: true };

test("chooses task evidence across recommendation types and separates budgeting from an API cost cap", () => {
  for (const [task, topic] of [
    ["Create a monthly budget", "finance"], ["Create a budget of $0.003 per request", "general"],
    ["Write a 16-bar rap verse", "creative"], ["Translate these song lyrics from Bulgarian to English", "translation"],
    ["Debug my Python code", "coding"], ["Translate from Bulgarian to English", "translation"],
    ["Read the uploaded PDF and summarize it", "documents"], ["Summarize these notes", "summarization"],
    ["Inspect a screenshot", "vision"], ["Analyze this audio recording", "audio"], ["Summarize a video clip", "video"],
    ["Use function calling to look up inventory", "tools"], ["Return a JSON Schema validated response", "structured"],
    ["Solve the algebra problem", "math"], ["Classify support tickets", "general"]
  ]) assert.equal(taskEvidenceTopic(task, analyzeTask({ ...options, task })), topic, task);
});

test("matches a published finance score only to the API route that was evaluated", () => {
  const rows = ["model,fmt,quant,finqa,finqa_n",
    "good,api,openrouter/nvidia/test:free,88.0,50.0", "partial,api,openrouter/nvidia/test:free,95,20",
    "local,gguf,Q4,99,50", "empty,api,openrouter/nvidia/other:free,,50", "invalid,api,openrouter/nvidia/another:free,200,50"];
  const [record, ...rest] = taskEvidenceSources.finance.normalize(rows.join("\n"));
  assert.deepEqual(rest, []);
  assert.deepEqual(record, { key: "nvidia/test:free", benchmark: "FinQA", score: 88, sampleSize: 50 });
  assert.equal(taskEvidenceKey({ source: "vercel", id: record.key }, "finance"), null);
  assert.equal(taskEvidenceKey({ source: "openrouter", id: "nvidia/test" }, "finance"), "nvidia/test");
});

test("keeps Google-reported coding scores aligned when model table columns change order", () => {
  const text = "| | Gemma 4  26B A4B | Gemma 4  31B | Gemma 3 27B |\n| - | - | - | - |\n| LiveCodeBench v6 | 77.1% | 80.0% | 29.1% |\n";
  assert.deepEqual(taskEvidenceSources.coding.normalize(text), [
    { key: "google/gemma-4-26b-a4b-it", benchmark: "LiveCodeBench v6", score: 77.1 },
    { key: "google/gemma-4-31b-it", benchmark: "LiveCodeBench v6", score: 80 }
  ]);
});

test("uses the exact repository and task for model card results, ignoring unverified open submissions", () => {
  const body = { id: "owner/example", evalResults: [
    { pullRequest: 3, verified: false, data: { dataset: { id: "allenai/olmOCR-bench" }, value: 0.99 } },
    { verified: true, filename: ".eval_results/ocr.yaml", data: { dataset: { id: "allenai/olmOCR-bench" }, value: 0.8 } }
  ] };
  assert.deepEqual(normalizeModelEvidence(body, "owner/example", "documents"), [
    { name: "olmOCR Bench", score: 0.8, verified: true, file: ".eval_results/ocr.yaml" }
  ]);
  assert.deepEqual(normalizeModelEvidence(body, "owner/variant", "documents"), []);
  assert.deepEqual(normalizeModelEvidence(body, "owner/example", "audio"), []);
});

test("published evidence breaks price ties while task requirements still apply", () => {
  const base = { source: "openrouter", comparable: true, priceKind: "published", free: true, inputs: ["text", "pdf"],
    outputs: ["text"], context: 16000, maxOutput: 4096, checkedAt: new Date().toISOString(), input: 0, output: 0, request: 0 };
  const models = [{ ...base, id: "x/first", name: "A" }, { ...base, id: "x/evidence", name: "Z" },
    { ...base, id: "x/other", name: "X", inputs: ["text"] }];
  const task = { ...options, task: "Read a PDF and create a budget" };
  assert.deepEqual(rankModels(models, task, analyzeTask(task), model => model.id === "x/first" ? -1 : 0).map(model => model.id),
    ["x/evidence", "x/first"]);
});

test("matches exact creative-writing versions and allows paid writing scores in Quality mode", () => {
  const script = "let leaderboardDataCreativeWritingV3 = `\nmodel_name,elo_score,creative_writing_score\n" +
    "claude-fable-5-1,2155.3,16.27\ngoogle/gemma-4-31B-it,1368.6,13.60\nclaude-fable-5-2,2300,17\n`;";
  const rows = taskEvidenceSources.creative.normalize(script);
  assert.deepEqual(rows.map(({ key, metric }) => [key, metric]), [
    ["anthropic/claude-fable-5.1", "Elo"], ["google/gemma-4-31b-it", "Elo"]
  ]);
  const base = { source: "openrouter", comparable: true, priceKind: "published", inputs: ["text"], outputs: ["text"],
    context: 16000, maxOutput: 4096, checkedAt: new Date().toISOString(), request: 0 };
  const free = { ...base, id: "gemma", modelSlug: "google/gemma-4-31b-it", free: true, input: 0, output: 0 };
  const paid = { ...base, id: "fable", modelSlug: "anthropic/claude-fable-5.1", free: false, input: 0.00001, output: 0.00005 };
  const task = { ...options, task: "Write rap lyrics", priority: "quality", freeOnly: false };
  const score = model => rows.find(row => row.key === taskEvidenceKey(model, "creative"))?.score ?? -1;
  assert.deepEqual(rankModels([free, paid], task, analyzeTask(task), score), [paid, free]);
  const onlyFree = { ...task, freeOnly: true };
  assert.deepEqual(rankModels([free, paid], onlyFree, analyzeTask(onlyFree), score), [free]);
  const byCost = { ...task, priority: "cost" };
  assert.deepEqual(rankModels([free, paid], byCost, analyzeTask(byCost), score), [free, paid]);
});

test("classifies a local code-rendered teaser and keeps explicit media inputs", () => {
  const xaos = "Use The Tea Ride as a reference for beat sync and write original Three.js code for a 30-second XAOS teaser where a stickman taps play on FOR REAL with DEVA and the camera dives through the player screen into a red wireframe world. Use my cover art and only my 30-second audio excerpt, flash the lights on the kicks, shake the scenery on the bass hits, and render a 1080 × 1920 MP4 locally with XAOS out on 4 DEC held for the last three seconds.";
  for (const [task, topic, hard, specialty] of [
    [xaos, "code-video", [], null],
    ["Write JavaScript and Three.js code for a 30-second vertical TikTok promo. Render a video locally.", "code-video", [], null],
    ["No AI generated videos, use code to render an animation.", "code-video", [], null],
    ["Inspect the uploaded image, then write Three.js code for an animation.", "code-video", ["image"], null],
    ["Analyze the attached audio waveform. Write code to render a video.", "code-video", ["audio"], null],
    ["Write code for a TikTok teaser. The model must accept video input.", "code-video", ["video"], null],
    ["Generate a video without code.", "general", [], "video generation"],
    ["Summarize this video.", "video", ["video"], null]
  ]) {
    const needs = analyzeTask({ ...options, freeOnly: false, task });
    assert.equal(taskEvidenceTopic(task, needs), topic, task);
    assert.deepEqual(needs.hard, hard, task);
    assert.equal(needs.specialty, specialty, task);
  }
});

test("ranks eligible Code to Video models by reported Elo and counts same-rate thinking as output", () => {
  const sourceRow = (id, output, thinking, data, overrides = {}) => ({
    id, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, context_length: 16000,
    endpoints: ["/api/v1/chat/completions"], reasoning: { mandatory: thinking > 0 },
    pricing: { prompt: "0", completion: String(output), internal_reasoning: String(thinking), ...overrides },
    benchmarks: { design_arena: data }
  });
  const score = elo => ({ arena: "agents", category: "codetovideo", elo });
  const [neon, free, separateRate, variable, other] = normalizeOffers("openrouter", [
    {
      ...sourceRow("google/gemini-4-neon", 0.000015, 0.000015, [score(1371)]),
      description: "Supports coding and\n  video input.\n\nExtra details."
    },
    sourceRow("test/free", 0, 0, [score(900)]),
    sourceRow("test/separate-rate", 0.000015, 0.00003, [score(1500)]),
    sourceRow("test/variable", 0.000015, 0.000015, [score(1600)], { overrides: [{ completion: "0.00003" }] }),
    sourceRow("test/other", 0, 0, [{ ...score(2000), arena: "models" }, { ...score(2000), category: "pdf" }, score("2000")])
  ], new Date().toISOString());
  assert.equal(neon.codeVideoElo, 1371);
  assert.equal(neon.description, "Supports coding and video input.");
  assert.equal(free.description, undefined);
  assert.equal(neon.outputIncludesReasoning, true);
  assert(Math.abs(estimate(neon, 1000, 500) - 0.0075) < Number.EPSILON);
  assert.equal(separateRate.priceKind, "variable");
  assert.equal(variable.priceKind, "variable");
  assert.equal(other.codeVideoElo, undefined);
  const task = { ...options, task: "Code an animation in Three.js.", priority: "quality", freeOnly: false };
  const models = [free, separateRate, variable, other, neon];
  const rank = settings => rankModels(models, settings, analyzeTask(settings), model => model.codeVideoElo ?? -1);
  assert.deepEqual(rank(task), [neon, free, other]);
  assert.deepEqual(rank({ ...task, freeOnly: true }), [free, other]);
  assert.deepEqual(rank({ ...task, priority: "cost" }), [free, other, neon]);
});

test("online evidence rejects unrecognized topics and model IDs before making a request", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected public lookup"));
  for (const path of ["/api/task-evidence?topic=constructor", "/api/model-evidence?topic=finance&id=evil/..",
    "/api/model-evidence?topic=finance&id=x/y:free", "/api/model-evidence?topic=constructor&id=x/y"]) {
    assert.equal((await worker.fetch(new Request("https://example.test" + path), {})).status, 400);
  }
});
