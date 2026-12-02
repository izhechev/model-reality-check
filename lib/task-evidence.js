const financeResults = "https://raw.githubusercontent.com/nsozturk/finance-llm-bench/main/results/summary.csv";
const gemmaCard = "https://huggingface.co/google/gemma-4-31B/raw/main/README.md";
const creativeResults = "https://eqbench.com/creative_writing.js";

function percentage(value) {
  if (!/^\d{1,3}(?:\.\d+)?$/.test(value ?? "")) return null;
  const result = Number(value);
  return result <= 100 ? result : null;
}

function finance(text) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const fields = header.replace(/^\uFEFF/, "").split(",");
  const [format, route, score, size] = ["fmt", "quant", "finqa", "finqa_n"].map(name => fields.indexOf(name));
  if ([format, route, score, size].includes(-1)) throw new Error("Unrecognized finance evidence header");
  const records = new Map();
  for (const line of lines) {
    // The selected public fields are plain scalars. Skip quoted or malformed rows.
    const cells = line.split(",");
    if (line.includes('"') || cells.length !== fields.length || cells[format] !== "api") continue;
    const match = /^openrouter\/([a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*(?::free)?)$/.exec(cells[route]);
    const value = percentage(cells[score]);
    const sampleSize = Number(cells[size]);
    if (!match || value === null || !Number.isSafeInteger(sampleSize) || sampleSize < 1 || sampleSize > 10000) continue;
    const prior = records.get(match[1]);
    if (!prior || sampleSize > prior.sampleSize) records.set(match[1], { key: match[1], benchmark: "FinQA", score: value, sampleSize });
  }
  return [...records.values()];
}

const gemmaColumns = new Map([
  ["Gemma 4 31B", "google/gemma-4-31b-it"],
  ["Gemma 4 26B A4B", "google/gemma-4-26b-a4b-it"],
  ["Gemma 4 12B Unified", "google/gemma-4-12b-it"],
  ["Gemma 4 E4B", "google/gemma-4-e4b-it"],
  ["Gemma 4 E2B", "google/gemma-4-e2b-it"]
]);

function coding(text) {
  for (const table of text.matchAll(/(?:^\|[^\n]*\|[ \t]*\r?\n)+/gm)) {
    const rows = table[0].trim().split(/\r?\n/).map(row => row.split("|").slice(1, -1).map(cell => cell.trim().replace(/\s+/g, " ")));
    const titles = rows[0];
    const scores = rows.find(row => row[0] === "LiveCodeBench v6");
    if (!scores || scores.length !== titles.length || !titles.some(title => gemmaColumns.has(title))) continue;
    return titles.flatMap((title, index) => {
      const key = gemmaColumns.get(title);
      const value = scores[index].endsWith("%") ? percentage(scores[index].slice(0, -1)) : null;
      return key && value !== null ? [{ key, benchmark: "LiveCodeBench v6", score: value }] : [];
    });
  }
  throw new Error("Unrecognized model card evidence table");
}

const creativeModels = new Map([
  ["gpt-6-astra", "openai/gpt-6-astra"],
  ["claude-fable-5-1", "anthropic/claude-fable-5.1"],
  ["claude-fable-5", "anthropic/claude-fable-5"],
  ["claude-opus-5", "anthropic/claude-opus-5"],
  ["claude-opus-5-5", "anthropic/claude-opus-5.5"],
  ["google/gemma-4-31b-it", "google/gemma-4-31b-it"],
  ["google/gemma-4-26b-a4b-it", "google/gemma-4-26b-a4b-it"],
  ["google/gemma-4-12b-it", "google/gemma-4-12b-it"]
]);

function creative(text) {
  // Read only the published leaderboard data. The upstream script is never executed.
  const table = /(?:^|\n)(?:let|const|var) leaderboardDataCreativeWritingV3\s*=\s*`([^`]+)`/.exec(text)?.[1];
  if (!table) throw new Error("Unrecognized EQ-Bench leaderboard data");
  const [header, ...lines] = table.trim().split(/\r?\n/);
  if (!header.startsWith("model_name,elo_score,")) throw new Error("Unrecognized EQ-Bench columns");
  const results = new Map();
  for (const line of lines) {
    const [label, raw] = line.split(",");
    const key = creativeModels.get(label.trim().toLowerCase());
    if (!key || !/^\d{1,4}(?:\.\d+)?$/.test(raw ?? "")) continue;
    results.set(key, { key, benchmark: "EQ-Bench Creative Writing v3", score: Number(raw), metric: "Elo" });
  }
  return [...results.values()];
}

export const taskEvidenceSources = Object.freeze({
  finance: { url: financeResults, normalize: finance, maxBytes: 128 * 1024 },
  coding: { url: gemmaCard, normalize: coding, maxBytes: 128 * 1024 },
  creative: { url: creativeResults, normalize: creative, maxBytes: 2 * 1024 * 1024 }
});

const hubBenchmarks = new Map([
  ["vals-ai/finance_agent", ["finance", "Finance Agent Benchmark"]],
  ["swe-bench/swe-bench_verified", ["coding", "SWE-bench Verified"]],
  ["datacurve/deep-swe", ["coding", "DeepSWE"]],
  ["allenai/olmocr-bench", ["documents", "olmOCR Bench"]],
  ["llamaindex/parsebench-2", ["documents", "ParseBench 2"]],
  ["mmmu/mmmu_pro", ["vision", "MMMU-Pro"]],
  ["hf-audio/open-asr-leaderboard", ["audio", "Open ASR Leaderboard"]],
  ["mme-benchmarks/video-mme-v2", ["video", "Video-MME v2"]],
  ["hkust-nlp/toolathlon", ["tools", "Toolathlon"]],
  ["liquidai/ifstruct-v1.0", ["structured", "IFStruct v1.0"]],
  ["openai/gsm8k", ["math", "GSM8K"]],
  ["matharena/aime_2026", ["math", "AIME 2026"]],
  ["tiger-lab/mmlu-pro", ["general", "MMLU-Pro"]]
]);

const cardTaskTypes = {
  translation: ["translation"], summarization: ["summarization"], documents: ["document-question-answering", "optical-character-recognition"],
  vision: ["visual-question-answering", "image-to-text"], audio: ["automatic-speech-recognition", "audio-classification"],
  video: ["video-question-answering", "video-classification"], coding: ["code-generation"], general: ["text-generation"]
};

export function normalizeModelEvidence(body, id, topic) {
  if (typeof body?.id !== "string" || body.id.toLowerCase() !== id.toLowerCase()) return [];
  const evaluations = Array.isArray(body.evalResults) ? body.evalResults : [];
  for (const result of evaluations) {
    const data = result?.data;
    const dataset = data?.dataset?.id;
    if (typeof dataset !== "string") continue;
    const benchmark = hubBenchmarks.get(dataset.toLowerCase());
    if (benchmark?.[0] !== topic || !Number.isFinite(data.value) || (result.pullRequest && result.verified !== true)) continue;
    const file = /^\.eval_results\/[A-Za-z0-9._-]+\.ya?ml$/.test(result.filename ?? "") ? result.filename : null;
    return [{ name: benchmark[1], score: data.value, verified: result.verified === true, file }];
  }

  const index = body.cardData?.["model-index"];
  if (!Array.isArray(index) || index.length !== 1 || !Array.isArray(index[0]?.results)) return [];
  const tasks = cardTaskTypes[topic] ?? [];
  for (const entry of index[0].results) {
    if (!tasks.includes(entry?.task?.type) || !Array.isArray(entry.metrics)) continue;
    const metric = entry.metrics.find(item => Number.isFinite(item?.value) && typeof item.name === "string" && item.name.length <= 60);
    const name = entry.dataset?.name;
    if (metric && typeof name === "string" && name.length <= 100) return [{ name, score: metric.value, metric: metric.name, file: "README.md" }];
  }
  return [];
}
