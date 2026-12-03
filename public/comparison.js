import { analyzeTask } from "./task-matcher.js";

const maxPriceAge = 24 * 60 * 60 * 1000;
export const modelIdPattern = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:-]+$/;

export function modelLink(model) {
  const { id, source } = model;
  const slug = source === "huggingface-inference" ? model.modelSlug ?? id.replace(/:[^:]+$/, "") : id;
  if (!modelIdPattern.test(slug) || slug.split("/").some(part => part === "." || part === "..")) return null;
  if (source === "openrouter") return "https://openrouter.ai/" + slug;
  if (source === "vercel") return slug.endsWith("-batch") ?
    "https://ai-gateway.vercel.sh/v1/models" : "https://vercel.com/ai-gateway/models/" + slug;
  if (source === "huggingface-inference") return "https://huggingface.co/" + slug + "#inference-providers";
  if (source === "huggingface") return "https://huggingface.co/" + slug;
  return null;
}

export function hasCurrentPrice(model, now = Date.now()) {
  if (model.source === "custom") return false;
  const checkedAt = Date.parse(model.checkedAt);
  return model.priceKind === "published" && Number.isFinite(checkedAt) && now - checkedAt < maxPriceAge &&
    (model.expiresAt == null || model.expiresAt > now);
}

export function estimate(model, inputTokens, outputTokens) {
  if (model.source !== "custom" && !hasCurrentPrice(model)) return null;
  if (![model.input, model.output, model.request].every(Number.isFinite)) return null;
  return model.input * inputTokens + model.output * outputTokens + model.request;
}

export function hasFeature(model, feature) {
  if (feature.startsWith("language:")) {
    return feature.slice(9).split("|").some(code => model.languages?.includes(code));
  }
  if (feature === "free") return model.free === true;
  const inputs = model.inputs ?? [];
  const parameters = model.parameters ?? [];
  if (feature === "pdf") return inputs.includes("file") || inputs.includes("pdf");
  if (feature === "json") return parameters.includes("response_format") || parameters.includes("structured_outputs");
  if (feature === "schema") return parameters.includes("structured_outputs");
  if (feature === "tools") return parameters.includes("tools");
  return inputs.includes(feature);
}

export function rankModels(models, options, needs = analyzeTask(options), evidenceRank = () => -1) {
  if (needs.specialty) return [];

  const price = model => estimate(model, needs.inputTokens, needs.outputTokens) ?? Infinity;
  const eligible = model => {
    const known = model.source !== "custom";
    if (known && (!model.comparable || !hasCurrentPrice(model) || !model.inputs?.includes("text") ||
        !model.outputs?.includes("text"))) return false;
    if (options.flexibleOnly && model.moderated !== false) return false;
    if (model.context == null ? known || needs.tokenNeeds.context !== null || needs.tokenNeeds.input !== null : model.context < needs.context) return false;
    if (model.maxOutput == null ? needs.askForOutputLimit : model.maxOutput < needs.outputTokens) return false;
    if (!needs.hard.every(feature => hasFeature(model, feature))) return false;

    if (needs.budget !== null) {
      if (needs.includesMedia && !model.free) return false;
      const cost = price(model);
      if (!Number.isFinite(cost)) return false;
      const atLimit = Math.abs(cost - needs.budget) <= Number.EPSILON * Math.max(cost, needs.budget);
      if (atLimit ? !needs.budgetInclusive : cost > needs.budget) return false;
    }
    return true;
  };

  const preferenceScore = model => needs.soft.filter(feature => hasFeature(model, feature)).length;
  const capabilityScore = model => {
    if (needs.hard.includes("json") && model.parameters?.includes("structured_outputs")) return 1;
    return 0;
  };
  const ordered = models.filter(eligible).sort((a, b) => {
    const customOrder = Number(a.source === "custom") - Number(b.source === "custom");
    if (customOrder) return customOrder;
    const preferences = preferenceScore(b) - preferenceScore(a);
    if (preferences) return preferences;
    if (options.priority === "speed") {
      const byLatency = (a.firstTokenMs ?? Infinity) - (b.firstTokenMs ?? Infinity);
      if (byLatency) return byLatency;
    }
    if (options.priority === "quality") {
      const byCapabilities = capabilityScore(b) - capabilityScore(a);
      if (byCapabilities) return byCapabilities;
      const byEvidence = evidenceRank(b) - evidenceRank(a);
      if (byEvidence) return byEvidence;
    }
    if (a.free !== b.free) return a.free ? -1 : 1;
    return price(a) - price(b) || Number(evidenceRank(b) >= 0) - Number(evidenceRank(a) >= 0) ||
      a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
  const shown = new Set();
  return ordered.filter(model => {
    const key = model.modelKey ?? model.source + ":" + model.id;
    if (shown.has(key)) return false;
    shown.add(key);
    return true;
  });
}

export function freePaidComparison(models, options, needs, evidenceRank) {
  const quality = { ...options, priority: "quality" };
  const requirements = { ...needs, hard: needs.hard.filter(feature => feature !== "free") };
  const listed = models.filter(model => model.source !== "custom");
  const [free] = rankModels(listed.filter(model => model.free), quality, requirements, evidenceRank);
  const [paid] = rankModels(listed.filter(model => !model.free &&
    (model.input > 0 || model.output > 0 || model.request > 0)), quality, requirements, evidenceRank);
  const differences = (model, other) => model && other
    ? needs.soft.filter(feature => feature !== "free" && hasFeature(model, feature) && !hasFeature(other, feature))
    : [];
  return { free, paid, freeExtras: differences(free, paid), paidExtras: differences(paid, free) };
}

export function money(value) {
  if (value === null) return "Unknown";
  if (value > 0 && value < 0.000001) return "< $0.000001";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6
  }).format(value);
}
