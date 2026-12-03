import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { codingEvidence } from "../scripts/coding-evidence.mjs";

const command = fileURLToPath(new URL("../scripts/compare.mjs", import.meta.url));
const origin = "https://example.test";
const task = "Read the uploaded PDF and write rap lyrics.";

function mockCatalog(failEvidence, coding) {
  const base = {
    source: "openrouter", provider: "OpenRouter", comparable: true, priceKind: "published",
    inputs: ["text", "pdf"], outputs: ["text"], context: 16000, maxOutput: 4096,
    checkedAt: new Date().toISOString(), request: 0
  };
  globalThis.fetch = async (url, options) => {
    if (url.origin !== "https://example.test" || options.body || options.method) process.exit(9);
    switch (url.pathname + url.search) {
      case "/api/catalog":
        return Response.json({ fetchedAt: base.checkedAt, data: coding ? [
          { ...base, id: "google/gemma-4-26b-a4b-it:free", name: "Gemma 26B", modelSlug: "google/gemma-4-26b-a4b-it", free: true, input: 0, output: 0 },
          { ...base, id: "google/gemma-4-31b-it:free", name: "Gemma 31B", modelSlug: "google/gemma-4-31b-it", free: true, input: 0, output: 0 },
          { ...base, id: "google/gemini-4-neon", name: "Gemini Neon", modelSlug: "google/gemini-4-neon", free: false, input: 0.000003, output: 0.000015 },
          { ...base, id: "google/lyria-3-clip-preview", name: "Music generator", free: true, input: 0, output: 0 },
          { ...base, id: "scaledown/toolcall:free", name: "Tool call only", free: true, input: 0, output: 0 },
          ...Array.from({ length: 11 }, (_, i) => ({ ...base, id: `test/free-${i}`, name: `Free model ${i}`, free: true, input: 0, output: 0 }))
        ] : [
          { ...base, id: "test/free:free", name: "Free model", modelSlug: "test/free", free: true, input: 0, output: 0 },
          { ...base, id: "test/paid", name: "Paid model", modelSlug: "test/paid", free: false, input: 0.000001, output: 0.000002 },
          { ...base, id: "test/text", name: "Text-only model", modelSlug: "test/text", free: true, input: 0, output: 0, inputs: ["text"] }
        ] });
      case "/api/task-evidence?topic=coding":
        return Response.json({ data: [
          { key: "google/gemma-4-26b-a4b-it", benchmark: "LiveCodeBench v6", score: 77.1 },
          { key: "google/gemma-4-31b-it", benchmark: "LiveCodeBench v6", score: 80 }
        ] });
      case "/api/task-evidence?topic=creative":
        if (failEvidence) return Response.json({ error: "Evidence unavailable" }, { status: 502 });
        return Response.json({ data: [
          { key: "test/free", benchmark: "Creative writing", score: 1200, metric: "Elo" },
          { key: "test/paid", benchmark: "Creative writing", score: 1600, metric: "Elo" },
          { key: "test/text", benchmark: "Creative writing", score: 2000, metric: "Elo" }
        ] });
      default:
        process.exit(9);
    }
  };
}

function run(args, { failEvidence = false, coding = false, json = true } = {}) {
  const loader = "data:text/javascript," + encodeURIComponent(`(${mockCatalog})(${failEvidence},${coding});`);
  const prompt = coding ? "Write Python code for a paper-trading crypto bot" : task;
  return spawnSync(process.execPath, ["--import", loader, command, prompt, "--base-url", origin,
    ...(json ? ["--json"] : []), ...args], { encoding: "utf8" });
}

test("the terminal keeps the task local, applies requirements, and opts in to paid recommendations", () => {
  const free = run(["--priority", "quality"]);
  assert.equal(free.status, 0, free.stderr);
  const freeReport = JSON.parse(free.stdout);
  assert.deepEqual(freeReport.results.map(model => model.id), ["test/free:free"]);
  assert.equal(freeReport.paidVsFree.paid.estimatedCostUsd, 0.002);

  const withPaid = run(["--priority", "quality", "--include-paid"]);
  assert.equal(withPaid.status, 0, withPaid.stderr);
  const paidReport = JSON.parse(withPaid.stdout);
  assert.deepEqual(paidReport.results.map(model => [model.id, model.evidence.score]), [["test/paid", 1600], ["test/free:free", 1200]]);
});

test("the terminal still compares current prices if benchmark evidence is unavailable", () => {
  const result = run([], { failEvidence: true });
  assert.equal(result.status, 0, result.stderr);
  const [{ evidence, estimatedCostUsd }] = JSON.parse(result.stdout).results;
  assert.equal(evidence.status, "unavailable");
  assert.equal(estimatedCostUsd, 0);
});

test("the terminal shows ten matches by default and explains scores from the same coding test", () => {
  const result = run(["--priority", "quality"], { coding: true });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.totalMatches, 13);
  assert.equal(report.results.length, 10);
  assert.deepEqual(report.results.slice(0, 2).map(model => model.name), ["Gemma 31B", "Gemma 26B"]);
  assert.match(report.results[0].rankReason, /2\.9 percentage points above Gemma 26B/);
  assert.equal(report.paidVsFree.paid.evidence.agent, "Antigravity CLI");
  assert.equal(report.paidVsFree.paid.evidence.score, 61.2);

  const human = run(["--priority", "quality", "--limit", "12"], { coding: true, json: false });
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /Showing 12 of 13 matching models/);
  assert.match(human.stdout, /Why it fits: Catalog lists text input and output\./);
  assert.match(human.stdout, /^\s+Source: https:\/\/huggingface\.co\/google\/gemma-4-31B#benchmark-results \(benchmark\)$/m);
  assert.match(human.stdout, /^\s+Source: https:\/\/openrouter\.ai\/google\/gemma-4-31b-it:free \(pricing and capabilities\)$/m);
});

test("supplemental coding evidence matches the exact model and published variant", () => {
  assert.equal(codingEvidence({ hubId: "LiquidAI/LFM3-1.7B" }).score, 73.46);
  assert.equal(codingEvidence({ modelSlug: "anthropic/claude-fable-5.2" }).effort, "max");
  assert.equal(codingEvidence({ modelSlug: "anthropic/claude-fable-5.2-fast" }), undefined);
  assert.equal(codingEvidence({ hubId: "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4" }), undefined);
});
