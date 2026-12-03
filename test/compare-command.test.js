import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const command = fileURLToPath(new URL("../scripts/compare.mjs", import.meta.url));
const origin = "https://example.test";
const task = "Read the uploaded PDF and write rap lyrics.";

function mockCatalog(failEvidence) {
  const base = {
    source: "openrouter", provider: "OpenRouter", comparable: true, priceKind: "published",
    inputs: ["text", "pdf"], outputs: ["text"], context: 16000, maxOutput: 4096,
    checkedAt: new Date().toISOString(), request: 0
  };
  globalThis.fetch = async (url, options) => {
    if (url.origin !== "https://example.test" || options.body || options.method) process.exit(9);
    switch (url.pathname + url.search) {
      case "/api/catalog":
        return Response.json({ fetchedAt: base.checkedAt, data: [
          { ...base, id: "test/free:free", name: "Free model", modelSlug: "test/free", free: true, input: 0, output: 0 },
          { ...base, id: "test/paid", name: "Paid model", modelSlug: "test/paid", free: false, input: 0.000001, output: 0.000002 },
          { ...base, id: "test/text", name: "Text-only model", modelSlug: "test/text", free: true, input: 0, output: 0, inputs: ["text"] }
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

function run(args, failEvidence = false) {
  const loader = "data:text/javascript," + encodeURIComponent(`(${mockCatalog})(${failEvidence});`);
  return spawnSync(process.execPath, ["--import", loader, command, task, "--base-url", origin, "--json", ...args], { encoding: "utf8" });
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
  const result = run([], true);
  assert.equal(result.status, 0, result.stderr);
  const [{ evidence, estimatedCostUsd }] = JSON.parse(result.stdout).results;
  assert.equal(evidence.status, "unavailable");
  assert.equal(estimatedCostUsd, 0);
});
