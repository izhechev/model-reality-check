import assert from "node:assert/strict";
import test from "node:test";
import { rankModels } from "../public/comparison.js";
import { analyzeTask } from "../public/task-matcher.js";
import { taskEvidenceKey, taskEvidenceTopic } from "../public/task-evidence.js";
import { normalizeModelEvidence, taskEvidenceSources } from "../lib/task-evidence.js";
import worker from "../public/_worker.js";

const options = { inputTokens: 1000, outputTokens: 500, priority: "cost", freeOnly: true };

test("chooses task evidence across recommendation types and separates budgeting from an API cost cap", () => {
  for (const [task, topic] of [
    ["Create a monthly budget", "finance"], ["Create a budget of $0.003 per request", "general"],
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
  assert.deepEqual(rankModels(models, task, analyzeTask(task), model => model.id !== "x/first").map(model => model.id),
    ["x/evidence", "x/first"]);
});

test("online evidence rejects unrecognized topics and model IDs before making a request", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected public lookup"));
  for (const path of ["/api/task-evidence?topic=constructor", "/api/model-evidence?topic=finance&id=evil/..",
    "/api/model-evidence?topic=finance&id=x/y:free", "/api/model-evidence?topic=constructor&id=x/y"]) {
    assert.equal((await worker.fetch(new Request("https://example.test" + path), {})).status, 400);
  }
});
