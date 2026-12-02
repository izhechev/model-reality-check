import assert from "node:assert/strict";
import test from "node:test";
import { analyzeTask } from "../public/task-matcher.js";
import { estimate, freePaidComparison, rankModels } from "../public/comparison.js";

const checkedAt = new Date().toISOString();
function model(id, capabilities = {}) {
  return {
    id, name: id, modelKey: id, source: "fixture", comparable: true, checkedAt, priceKind: "published",
    input: 0.000002, output: 0.000002, request: 0, free: false,
    context: 16000, maxOutput: 4096, inputs: ["text"], outputs: ["text"], parameters: [],
    ...capabilities
  };
}

const models = [
  model("base-free", { input: 0, output: 0, free: true, languages: ["en"] }),
  model("json-free", { input: 0, output: 0, free: true, parameters: ["response_format"], languages: ["en"] }),
  model("schema", { parameters: ["structured_outputs"], languages: ["en", "de"] }),
  model("vision-json", { inputs: ["text", "image"], parameters: ["response_format"], languages: ["en"] }),
  model("vision-pdf", { inputs: ["text", "image", "pdf"], parameters: ["structured_outputs"], languages: ["bg", "en"] }),
  model("files", { inputs: ["text", "file"], languages: ["en"] }),
  model("docx", { inputs: ["text", "docx"], languages: ["en"] }),
  model("audio-json", { inputs: ["text", "audio"], parameters: ["response_format"], languages: ["en"] }),
  model("video", { inputs: ["text", "video"] }),
  model("tools", { parameters: ["tools"], languages: ["en"] }),
  model("long-free", { context: 64000, maxOutput: 8192, input: 0, output: 0, free: true, languages: ["en"] }),
  model("short-output", { context: 64000, maxOutput: 512, input: 0, output: 0, free: true }),
  model("unlisted-limit", { context: 64000, maxOutput: null, input: 0, output: 0, free: true }),
  model("language-unknown"),
  model("high-price", { input: 0.00001, output: 0.00003 }),
  model("stale", { checkedAt: "2000-01-01T00:00:00Z" }),
  model("variable", { priceKind: "variable" }),
  model("batch", { comparable: false }),
  model("image-only", { outputs: ["image"] })
];

const cases = [
  { task: "Read an incoming JSON file and classify customer support messages by urgency.", hard: [], first: "base-free",
    reject: ["image-only", "stale", "variable", "batch"] },
  { task: "Write a tutorial about JSON Schema and compare the PNG file format.", hard: [], first: "base-free" },
  { task: "Extract invoice fields from an image and return JSON.", hard: ["image", "json"], only: ["vision-json", "vision-pdf"] },
  { task: "Return a JSON Schema validated response.", hard: ["schema"], only: ["schema", "vision-pdf"] },
  { task: "Read a PDF and summarize the main findings.", hard: ["pdf"], only: ["files", "vision-pdf"] },
  { task: "Read a PDF and inspect the screenshot. Return JSON Schema output.", hard: ["image", "pdf", "schema"], only: ["vision-pdf"] },
  { task: "Summarize the uploaded DOCX document.", hard: ["docx"], only: ["docx"] },
  { task: "Analyze an audio recording and return JSON.", hard: ["audio", "json"], only: ["audio-json"] },
  { task: "Summarize a video clip.", hard: ["video"], only: ["video"] },
  { task: "Use function calling to look up inventory.", hard: ["tools"], only: ["tools"] },
  { task: "Classify the messages. Tool calling is optional.", hard: [], soft: ["tools"], first: "tools", accept: ["base-free"] },
  { task: "No images, just summarize the text and return JSON.", hard: ["json"], first: "json-free", accept: ["vision-pdf"] },
  { task: "Summarize the text. JSON output is not needed.", hard: [], first: "base-free" },
  { task: "Translate from Bulgarian to English.", hard: ["language:bg", "language:en"], only: ["vision-pdf"] },
  { task: "Summarize in Welsh or Icelandic.", hard: ["language:cy|is"], only: [] },
  { task: "Free models only. Require a 32K-token context window and 2,000 output tokens.", hard: ["free"], context: 32000,
    output: 2000, only: ["long-free"] },
  { task: "Classify text with a budget of $0.003 per request.", hard: [], budget: 0.003, inclusive: true,
    accept: ["schema"], reject: ["high-price"] },
  { task: "Keep the cost under $0.005 per request. Use 2k input tokens.", hard: [], budget: 0.005,
    inclusive: false, input: 2000, only: ["base-free", "json-free", "long-free", "short-output", "unlisted-limit"] },
  { task: "Generate an image for a book cover.", hard: [], specialty: "image generation", only: [] },
  { task: "Generate an image description from an uploaded screenshot. Prefer JSON output if possible.", hard: ["image"],
    soft: ["json"], only: ["vision-json", "vision-pdf"] }
];

for (const item of cases) {
  test(item.task, () => {
    const options = { task: item.task, inputTokens: 1000, outputTokens: 500, priority: "cost", freeOnly: false, flexibleOnly: false };
    const needs = analyzeTask(options);
    assert.deepEqual([...needs.hard].sort(), [...item.hard].sort());
    assert.deepEqual([...needs.soft].sort(), [...(item.soft ?? [])].sort());
    assert.equal(needs.specialty, item.specialty ?? null);
    if (item.context) assert.equal(needs.context, item.context);
    if (item.output) assert.equal(needs.outputTokens, item.output);
    if (item.input) assert.equal(needs.inputTokens, item.input);
    if (item.budget) {
      assert.equal(needs.budget, item.budget);
      assert.equal(needs.budgetInclusive, item.inclusive);
    }
    const ranked = rankModels(models, options, needs);
    const ids = ranked.map(model => model.id);
    if (item.only) assert.deepEqual([...ids].sort(), [...item.only].sort());
    if (item.first) assert.equal(ids[0], item.first);
    for (const id of item.accept ?? []) assert(ids.includes(id), "Expected " + id);
    for (const id of item.reject ?? []) assert(!ids.includes(id), "Unexpected " + id);
    if (needs.budget !== null) {
      for (const result of ranked) {
        assert(estimate(result, needs.inputTokens, needs.outputTokens) <= needs.budget);
      }
    }
  });
}

test("compares eligible free and paid listings while keeping recommendation filters intact", () => {
  const task = { task: "Classify these messages. Tool calling is optional.", inputTokens: 1000, outputTokens: 500,
    priority: "cost", freeOnly: true, flexibleOnly: false };
  const free = model("free", { free: true, input: 0, output: 0 });
  const paid = model("paid", { parameters: ["tools"] });
  const costly = model("costly", { parameters: ["tools"], input: 0.00001 });
  const other = model("unconfirmed-free", { input: 0, output: 0 });
  const candidates = [free, paid, costly, other, model("custom", { source: "custom" })];
  const score = item => item === costly ? 90 : item === paid ? 80 : -1;
  const needs = analyzeTask(task);
  assert.deepEqual(freePaidComparison(candidates, task, needs, score), {
    free, paid: costly, freeExtras: [], paidExtras: ["tools"]
  });
  assert.deepEqual(rankModels(candidates, task, needs, score), [free]);
  const capped = { ...task, task: task.task + " Keep the cost under $0.005 per request." };
  assert.equal(freePaidComparison(candidates, capped, analyzeTask(capped), score).paid, paid);
  const required = { ...task, task: "Use tool calling to look up inventory." };
  assert.equal(freePaidComparison(candidates, required, analyzeTask(required), score).free, undefined);
  const zeroBudget = { ...task, task: task.task + " Budget of $0 per request." };
  assert.equal(freePaidComparison(candidates, zeroBudget, analyzeTask(zeroBudget), score).paid, undefined);
});
