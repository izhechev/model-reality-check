import { parseArgs, stripVTControlCharacters } from "node:util";
import { estimate, freePaidComparison, modelLink, money, rankModels } from "../public/comparison.js";
import { comparisonEvidence, evidenceTopics, taskEvidenceTopic } from "../public/task-evidence.js";
import { analyzeTask, requirementLabel } from "../public/task-matcher.js";

const liveOrigin = "https://model-reality-check.pages.dev";
const help = `Usage: npm run compare -- "Describe your task" [options]

  --include-paid           Include paid listings in the main results
  --priority <mode>        cost, quality, or speed (default: cost)
  --input-tokens <count>   Estimated input tokens (default: 1000)
  --output-tokens <count>  Estimated output tokens (default: 500)
  --limit <count>          Maximum results, 1–10 (default: 3)
  --json                   Print JSON for scripts
  --base-url <origin>      Use another Model Reality Check server
  -h, --help               Show this help`;

const terminalText = value => stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");

function readCount(raw, label, maximum) {
  const count = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(count) || count < 1 || count > maximum) {
    throw new Error(`${label} must be a whole number from 1 to ${maximum}.`);
  }
  return count;
}

function readOrigin(raw) {
  const url = URL.parse(raw);
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("--base-url must be an HTTP or HTTPS origin, such as http://127.0.0.1:8788.");
  }
  return url.origin;
}

async function getData(origin, path) {
  let response;
  let payload;
  try {
    response = await fetch(new URL(path, origin), {
      headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(15000)
    });
    payload = await response.json();
  } catch {
    throw new Error(`Could not read ${path.split("?")[0]} from ${origin}.`);
  }
  if (!response.ok || !Array.isArray(payload?.data)) {
    throw new Error(typeof payload?.error === "string" ? payload.error : `Unexpected response from ${origin}.`);
  }
  return payload;
}

async function findEvidence(origin, model, topic, record, topicUnavailable) {
  if (record) {
    const source = evidenceTopics[topic];
    return { status: "published", ...record, unit: record.metric ?? "%", sourceUrl: source.link, scope: source.scope };
  }

  const id = model.hubId;
  const sourceUrl = modelLink({ id, source: "huggingface" });
  if (topic !== "code-video" && sourceUrl && !id.includes(":")) {
    try {
      const { data: [result], sha } = await getData(origin, "/api/model-evidence?" + new URLSearchParams({ id, topic }));
      if (result) {
        const fileUrl = result.file && /^[a-f0-9]{40}$/i.test(sha) ? `${sourceUrl}/blob/${sha}/${result.file}` : sourceUrl;
        return { status: "published", benchmark: result.name, score: result.score, unit: result.metric ?? null, sourceUrl: fileUrl };
      }
    } catch {
      return { status: "unavailable" };
    }
  }
  return { status: topicUnavailable ? "unavailable" : "no-match" };
}

function summarize(model, needs, evidence) {
  return {
    id: model.id, name: model.name, provider: model.provider, source: model.source, sourceUrl: modelLink(model),
    free: model.free, quoteScope: model.quoteScope, estimatedCostUsd: estimate(model, needs.inputTokens, needs.outputTokens),
    inputUsdPerMillion: model.input * 1000000, outputUsdPerMillion: model.output * 1000000,
    contextWindow: model.context, maxOutputTokens: model.maxOutput ?? null, firstTokenMs: model.firstTokenMs ?? null,
    outputIncludesReasoning: model.outputIncludesReasoning === true, evidence
  };
}

function printReport(report) {
  const { requirements, results, paidVsFree, catalog, priority } = report;
  const lines = [`Model comparison · ${priority} · ${report.freeOnly ? "free only" : "free and paid"}`];
  if (catalog) lines.push(`Catalog checked ${catalog.fetchedAt ?? "at an unknown time"}`);
  const unavailable = catalog?.sources.filter(source => source.status !== "ok").map(source => source.name) ?? [];
  if (unavailable.length) lines.push(`Catalog sources unavailable: ${unavailable.join(", ")}`);
  if (requirements.required.length) lines.push(`Requires ${requirements.required.join(", ")}`);
  if (requirements.preferred.length) lines.push(`Prefers ${requirements.preferred.join(", ")}`);
  lines.push(`Estimate for ${requirements.inputTokens} input and ${requirements.outputTokens} output tokens, plus any listed request fee`);
  if (requirements.budgetUsd !== null) {
    const cap = requirements.budgetInclusive ? "Up to" : "Under";
    lines.push(`${cap} ${money(requirements.budgetUsd)} per request`);
  }
  if (requirements.includesMedia) lines.push("Media charges are separate.");
  if (report.specialty) lines.push("", `Discover handles ${report.specialty}. Open ${liveOrigin}/#discover`);
  else if (!results.length) lines.push("No listing with a current price meets these requirements.");
  results.forEach((model, index) => {
    const details = [model.provider, model.quoteScope].filter(Boolean).join(" · ");
    lines.push("", `${index + 1}. ${model.name} · ${details}`,
      `   ${money(model.estimatedCostUsd)} per request · ${money(model.inputUsdPerMillion)} in / ${money(model.outputUsdPerMillion)} out per 1M tokens`,
      `   ${model.contextWindow.toLocaleString("en-US")} context tokens · ${model.maxOutputTokens == null ? "output limit unlisted" : `${model.maxOutputTokens.toLocaleString("en-US")} max output tokens`}`);
    if (model.outputIncludesReasoning) lines.push("   Output price includes thinking tokens.");
    if (priority === "speed" && model.firstTokenMs != null) lines.push(`   Published time to first token: ${model.firstTokenMs} ms`);
    if (model.evidence.status === "published") {
      const { benchmark, score, unit, sourceUrl, scope, sampleSize } = model.evidence;
      const unitLabel = unit === "%" ? unit : unit ? ` ${unit}` : "";
      const sample = sampleSize ? ` on ${sampleSize} questions` : "";
      lines.push(`   ${benchmark}: ${score}${unitLabel}${sample} · ${sourceUrl}`);
      if (scope) lines.push(`   ${scope}`);
    } else {
      lines.push(model.evidence.status === "unavailable" ? "   A benchmark source could not be checked." : "   No matching published benchmark found.");
    }
    if (model.sourceUrl) lines.push(`   Source: ${model.sourceUrl}`);
  });
  if (paidVsFree?.free || paidVsFree?.paid) {
    lines.push("", "Paid vs free difference · top listings by quality");
    for (const [label, model] of [["Free", paidVsFree.free], ["Paid", paidVsFree.paid]]) {
      lines.push(model ? `   ${label}: ${model.name} · ${money(model.estimatedCostUsd)} per request` : `   ${label}: No matching listing`);
    }
  }
  console.log(lines.map(terminalText).join("\n"));
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    help: { type: "boolean", short: "h" }, json: { type: "boolean" }, "include-paid": { type: "boolean" },
    priority: { type: "string", default: "cost" }, limit: { type: "string", default: "3" },
    "input-tokens": { type: "string", default: "1000" }, "output-tokens": { type: "string", default: "500" },
    "base-url": { type: "string", default: liveOrigin }
  } });
  if (values.help) return console.log(help);
  const task = positionals.join(" ").trim();
  if (!task || task.length > 1500) throw new Error("Enter a task of 1–1500 characters. Run npm run compare -- --help for examples of the options.");
  if (!["cost", "quality", "speed"].includes(values.priority)) throw new Error("--priority must be cost, quality, or speed.");
  const origin = readOrigin(values["base-url"]);
  const limit = readCount(values.limit, "--limit", 10);
  const inputTokens = readCount(values["input-tokens"], "--input-tokens", 10000000);
  const outputTokens = readCount(values["output-tokens"], "--output-tokens", 10000000);
  const options = { task, inputTokens, outputTokens, requireOutputLimit: outputTokens !== 500,
    priority: values.priority, freeOnly: !values["include-paid"] };
  const needs = analyzeTask(options);
  const topic = taskEvidenceTopic(task, needs);
  const report = {
    priority: options.priority, freeOnly: needs.hard.includes("free"), evidenceTopic: topic, specialty: needs.specialty,
    requirements: { required: needs.hard.map(requirementLabel), preferred: needs.soft.map(requirementLabel),
      inputTokens: needs.inputTokens, outputTokens: needs.outputTokens, contextTokens: needs.context,
      budgetUsd: needs.budget, budgetInclusive: needs.budgetInclusive, includesMedia: needs.includesMedia },
    catalog: null, results: [], paidVsFree: null
  };

  if (!needs.specialty) {
    const published = topic !== "code-video" && Object.hasOwn(evidenceTopics, topic)
      ? getData(origin, "/api/task-evidence?" + new URLSearchParams({ topic })).catch(() => null) : undefined;
    const [{ data: models, fetchedAt, sources }, topicResponse] = await Promise.all([getData(origin, "/api/catalog"), published]);
    report.catalog = { fetchedAt, sources: sources ?? [] };
    const { recordFor, evidenceRank } = comparisonEvidence(topic, topicResponse?.data);
    const matches = rankModels(models, options, needs, evidenceRank).slice(0, limit);
    report.results = await Promise.all(matches.map(async model =>
      summarize(model, needs, await findEvidence(origin, model, topic, recordFor(model), topicResponse === null))));
    const { free, paid, freeExtras, paidExtras } = freePaidComparison(models, options, needs, evidenceRank);
    const summarizeReference = model => {
      if (!model) return null;
      const record = recordFor(model);
      const evidence = record ? { ...record, unit: record.metric ?? "%", sourceUrl: evidenceTopics[topic].link } : null;
      return summarize(model, needs, evidence);
    };
    report.paidVsFree = { free: summarizeReference(free), paid: summarizeReference(paid),
      freeExtras: freeExtras.map(requirementLabel), paidExtras: paidExtras.map(requirementLabel) };
  }

  if (values.json) console.log(JSON.stringify(report, null, 2));
  else printReport(report);
}

try {
  await main();
} catch (error) {
  console.error(terminalText(error.message));
  process.exitCode = 1;
}
