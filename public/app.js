import { planSearch } from "./task-agent.js";
import { estimate, freePaidComparison, hasCurrentPrice, modelIdPattern, modelLink, money, rankModels } from "./comparison.js";
import { analyzeTask, requirementLabel } from "./task-matcher.js";
import { benchmarkGateways, benchmarkModel, canBenchmark } from "./benchmark.js";
import { comparisonEvidence, evidenceTopics, taskEvidenceTopic } from "./task-evidence.js";

const byId = id => document.getElementById(id);
const refreshButton = byId("refresh");
const compareForm = byId("compare-form");
const catalogPanel = byId("catalog-panel");
const benchmarkForm = byId("benchmark-form");
const benchmarkKeys = new Map([["openrouter", byId("benchmark-key")], ["vercel", byId("benchmark-vercel-key")]]);
const benchmarkButton = byId("benchmark-run");
const benchmarkOnly = byId("benchmark-only");
const benchmarkGateway = byId("benchmark-gateway");
const validPages = ["compare", "discover", "watchlist", "notebook"];
const number = new Intl.NumberFormat("en-US");
const checkedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const storageKey = key => "model-reality-check-v1/" + key;

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(storageKey(key))) ?? fallback;
  } catch {
    return fallback;
  }
}

function loadList(key) {
  const stored = read(key, []);
  return Array.isArray(stored) ? stored : [];
}

function write(key, data) {
  try {
    localStorage.setItem(storageKey(key), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

const savedCatalog = read("catalog", null);
const state = {
  catalog: Array.isArray(savedCatalog?.data) ? savedCatalog.data : [],
  fetchedAt: savedCatalog?.fetchedAt ?? null,
  custom: loadList("custom"),
  watchlist: loadList("watchlist"),
  notes: loadList("notes"),
  loadingCatalog: false,
  catalogLimit: 20,
  nicheRequest: null,
  nicheQuery: null,
  nicheModels: new Map(),
  nicheNext: {},
  starter: null,
  starterLoading: false,
  starterLimit: 12,
  comparison: null,
  benchmarks: null,
  evidence: new Map()
};

function element(tag, classes, text) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (text !== undefined) node.textContent = text;
  return node;
}

function action(label, handler) {
  const button = element("button", "text-button", label);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function link(label, href) {
  const node = element("a", "source-link", label);
  node.href = href;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}

function priceText(model) {
  if (model.source === "custom") return "User entered rates";
  if (model.priceKind === "variable") return "Pricing varies";
  if (model.comparable === false && model.quoteScope !== "Batch rate") return "See source for task pricing";
  if (!hasCurrentPrice(model)) return model.priceKind === "published" ? "Price needs a refresh" : "Token price unconfirmed";
  const rates = money(model.input * 1000000) + " in / " + money(model.output * 1000000) + " out per million tokens";
  if (model.quoteScope === "Batch rate") return "Batch rate · " + rates;
  return model.free ? "Listed free" : rates;
}

function status(id, message, error = false) {
  const node = byId(id);
  node.textContent = message;
  node.dataset.error = String(error);
}

function page() {
  const hash = location.hash.slice(1);
  const view = validPages.includes(hash) ? hash : "compare";
  document.querySelectorAll("[data-view]").forEach(node => {
    node.hidden = node.dataset.view !== view;
  });
  document.querySelectorAll("[data-page]").forEach(node => {
    if (node.dataset.page === view) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  });
  if (view === "discover") {
    if (state.nicheQuery === null && !state.starter) void loadStarter();
    else renderNiche();
  }
  if (view === "watchlist") renderWatchlist();
  if (view === "notebook") renderNotebook();
}

function allModels() {
  return [...state.catalog, ...state.custom];
}

let agentPlan = null;

function formOptions() {
  return {
    task: byId("task").value.trim(),
    inputTokens: byId("input-tokens").valueAsNumber,
    outputTokens: byId("output-tokens").valueAsNumber,
    requireOutputLimit: byId("output-tokens").valueAsNumber !== Number(byId("output-tokens").defaultValue),
    priority: new FormData(compareForm).get("priority"),
    freeOnly: byId("free-only").checked,
    flexibleOnly: byId("flexible-only").checked
  };
}

function markComparison() {
  if (compareForm.checkValidity()) state.comparison = formOptions();
  renderComparison();
}

function metric(label, value) {
  const row = element("div", "metric");
  row.append(element("small", "", label), element("strong", "", value));
  return row;
}

function benchmarkCard(entry) {
  const card = element("article", "comparison-card");
  const heading = element("div", "model-heading");
  const result = entry.result;
  const gateway = benchmarkGateways[entry.model.source];
  const source = entry.eligible ? [`${gateway} free route`, result?.provider].filter(Boolean).join(" · ") : entry.model.provider;
  heading.append(element("h3", "", entry.model.name), element("p", "small subtle", source));
  const milliseconds = value => value == null ? "—" : number.format(Math.round(value)) + " ms";
  const rate = result?.tokensPerSecond == null ? (result ? "Unavailable" : "—") : result.tokensPerSecond.toFixed(1);
  const note = element("p", "small subtle", entry.message);
  card.append(heading, metric("Time to first token", milliseconds(result?.firstTokenMs)),
    metric("Tokens per second (end to end)", rate), metric("Total response time", milliseconds(result?.totalMs)), note);
  return { card, note };
}

function setBenchmarkModels(models, hasAlternatives) {
  byId("benchmark-panel").hidden = models.length === 0 && !benchmarkOnly.checked;
  byId("benchmark-gateway-field").hidden = !benchmarkOnly.checked;
  const entries = models.map(model => {
    const eligible = canBenchmark(model);
    return { model, eligible, message: eligible ? "Ready" : "No supported free benchmark route" };
  });
  byId("benchmark-filter").hidden = !benchmarkOnly.checked && !hasAlternatives;
  const signature = JSON.stringify(entries.map(({ model, eligible }) => [model.source, model.id, eligible]));
  if (state.benchmarks?.signature === signature) return;
  state.benchmarks?.controller?.abort();
  state.benchmarks = { signature, entries, controller: null };
  const eligible = entries.filter(entry => entry.eligible).length;
  byId("benchmark-count").textContent = entries.length ? `${eligible} of ${entries.length} supported` : "";
  byId("benchmark-help").hidden = eligible === 0;
  benchmarkForm.hidden = eligible === 0;
  benchmarkButton.disabled = false;
  for (const [source, input] of benchmarkKeys) {
    byId(`benchmark-${source}-credentials`).hidden = !entries.some(entry => entry.eligible && entry.model.source === source);
    input.value = "";
  }
  status("benchmark-status", eligible || !entries.length ? "" : "None of these recommendations has a supported free benchmark route.");
  const results = byId("benchmark-results");
  results.hidden = eligible === 0;
  results.replaceChildren(...(eligible ? entries.map(entry => benchmarkCard(entry).card) : []));
}

benchmarkForm.addEventListener("submit", async event => {
  event.preventDefault();
  const batch = state.benchmarks;
  if (!batch || batch.controller) return;
  const eligible = batch.entries.filter(entry => entry.eligible);
  if (!eligible.length) return;

  const keys = new Map();
  for (const [source, input] of benchmarkKeys) {
    if (input.value.trim()) keys.set(source, input.value.trim());
    input.value = "";
  }
  const runnable = eligible.filter(entry => keys.has(entry.model.source));
  if (!runnable.length) {
    status("benchmark-status", "Enter an API key for a gateway shown here.", true);
    benchmarkKeys.get(eligible[0].model.source).focus();
    return;
  }
  const controller = new AbortController();
  batch.controller = controller;
  benchmarkButton.disabled = true;
  const results = byId("benchmark-results");
  for (const entry of eligible) {
    entry.result = null;
    entry.message = keys.has(entry.model.source) ? "Waiting" : `Add an API key for ${benchmarkGateways[entry.model.source]} to run this model`;
  }
  const cards = batch.entries.map(benchmarkCard);
  results.replaceChildren(...cards.map(({ card }) => card));
  let completed = 0;
  const halted = new Set();
  for (const [index, entry] of batch.entries.entries()) {
    const { source } = entry.model;
    if (!entry.eligible || !keys.has(source)) continue;
    if (halted.has(source)) {
      cards[index].note.textContent = `Skipped after an account error on ${benchmarkGateways[source]}`;
      continue;
    }
    cards[index].note.textContent = "Running…";
    status("benchmark-status", "Testing " + entry.model.name + "…");
    try {
      entry.result = await benchmarkModel(entry.model, keys.get(source), { signal: controller.signal });
      if (controller.signal.aborted) return;
      entry.message = entry.result.outputTokens == null ? "Run complete · token count unavailable" :
        number.format(entry.result.outputTokens) + " output tokens";
      completed++;
    } catch (error) {
      if (controller.signal.aborted) return;
      entry.message = error.message;
      if (error.stopGateway) halted.add(source);
    }
    cards[index].card.replaceWith(benchmarkCard(entry).card);
  }
  batch.controller = null;
  benchmarkButton.disabled = false;
  status("benchmark-status", `${completed} of ${runnable.length} free benchmark runs completed.`, completed !== runnable.length);
});
benchmarkOnly.addEventListener("change", renderComparison);
benchmarkGateway.addEventListener("change", renderComparison);

function isSaved(model) {
  return state.watchlist.some(item => item.id === model.id && item.source === model.source);
}

function updateWatchButton(button, saved) {
  button.textContent = saved ? "Remove from watchlist" : "Watch model";
  button.setAttribute("aria-label", button.textContent + " · " + button.dataset.watchName);
}

function savedAction(model) {
  const button = action("", () => setSaved(model, !isSaved(model)));
  button.dataset.watchId = model.id;
  button.dataset.watchSource = model.source;
  button.dataset.watchName = model.name;
  updateWatchButton(button, isSaved(model));
  return button;
}

function setSaved(model, save) {
  const items = state.watchlist.filter(item => item.id !== model.id || item.source !== model.source);
  if (save) items.unshift({ id: model.id, name: model.name, provider: model.provider, source: model.source });
  if (!write("watchlist", items)) {
    status("app-status", "Could not save changes in this browser.", true);
    return;
  }
  state.watchlist = items;
  document.querySelectorAll("[data-watch-id]").forEach(button => {
    if (button.dataset.watchId === model.id && button.dataset.watchSource === model.source) updateWatchButton(button, save);
  });
  status("app-status", save ? "Saved " + model.name + " to your watchlist." : "Removed " + model.name + " from your watchlist.");
}

function openNote(name) {
  byId("note-model").value = name;
  location.hash = "notebook";
  page();
  byId("note-task").focus();
}

function resultCard(model, options, needs, label, highlighted, evidence) {
  const card = element("article", "comparison-card" + (highlighted ? " highlight" : ""));
  const heading = element("div", "model-heading");
  const priceOrigin = model.source === "custom" ? "User entered rates" : model.quoteScope;
  const latency = options.priority === "speed" && model.firstTokenMs ? number.format(model.firstTokenMs) + " ms to first token" : null;
  const details = [model.provider, priceOrigin, latency].filter(Boolean).join(" · ");
  heading.append(element("p", "tag", label), element("h3", "", model.name), element("p", "small subtle", details));
  const cost = estimate(model, needs.inputTokens, needs.outputTokens);
  const actions = element("div", "comparison-actions");
  const source = modelLink(model);
  if (source) actions.append(link("View source", source));
  const language = model.languageEvidence;
  if (language && [...needs.hard, ...needs.soft].some(requirement => requirement.startsWith("language:")) &&
      modelIdPattern.test(language.id) && /^[a-f0-9]{40}$/i.test(language.sha)) {
    const href = modelLink({ id: language.id, source: "huggingface" });
    if (href) actions.append(link("Language evidence", href + "/blob/" + language.sha + "/README.md"));
  }
  heading.append(recommendationReason(model, needs, evidence));
  actions.append(savedAction(model), action("Log test", () => openNote(model.name)));
  const rates = money(model.input === null ? null : model.input * 1000000) +
    " / " + money(model.output === null ? null : model.output * 1000000);
  card.append(heading,
    metric("Estimated cost per request", money(cost)),
    metric("Input / output per million tokens", rates),
    metric("Context window", model.context === null ? "Unknown" : number.format(model.context) + " tokens"),
    actions);
  return card;
}

function checkEvidence(url, options) {
  const cached = state.evidence.get(url);
  if (cached && (cached.state === "loading" || cached.expires > Date.now())) {
    cached.options = options;
    return cached;
  }
  const entry = { state: "loading", data: [], options };
  state.evidence.set(url, entry);
  void getData(url).then(result => {
    Object.assign(entry, { ...result, state: "ready", expires: Date.now() + 10 * 60 * 1000 });
  }).catch(() => {
    Object.assign(entry, { state: "unavailable", expires: Date.now() + 60 * 1000 });
  }).finally(() => {
    if (state.comparison === entry.options && !state.benchmarks?.controller) renderComparison();
  });
  return entry;
}

function recommendationReason(model, needs, { topic, published, hub, record }) {
  const reason = element("div", "small subtle");
  if (model.source === "custom") {
    reason.append(element("p", "", "Why it fits · Uses the rates and limits you entered."));
    return reason;
  }
  const inputs = needs.hard.filter(feature => feature !== "free").map(requirementLabel);
  const fit = inputs.length ? "Catalog lists " + inputs.join(", ") + "." : "Catalog lists text input and output.";
  reason.append(element("p", "", "Why it fits · " + fit + (needs.budget !== null ? " Fits the API cost limit." : "")));

  const evidence = element("p", "");
  if (record) {
    const source = evidenceTopics[topic];
    const sample = record.sampleSize ? " on " + number.format(record.sampleSize) + " financial-report questions" : "";
    evidence.append(record.benchmark + " · " + scoreText(record) + sample + ". ", link(source.source, source.link));
  } else if (hub?.data.length) {
    const result = hub.data[0];
    const source = modelLink({ id: model.hubId, source: "huggingface" });
    const file = result.file && hub.sha ? source + "/blob/" + hub.sha + "/" + result.file : source;
    const metricName = result.metric ?? "Reported score";
    evidence.append(result.name + " · " + metricName + " " + number.format(result.score) + ". ",
      link(result.verified ? "Verified Hub result" : "Model card evaluation", file));
  } else if (published?.state === "loading" || hub?.state === "loading") {
    evidence.textContent = "Checking published benchmarks…";
  } else if (published?.state === "unavailable" || hub?.state === "unavailable") {
    evidence.textContent = "A benchmark source could not be checked.";
  } else if (!published && !hub) {
    evidence.textContent = "No linked benchmark result for this model.";
  } else {
    evidence.textContent = "No matching score in the sources checked.";
  }
  reason.append(evidence);
  return reason;
}

function describeMatch(needs, options) {
  const required = needs.hard.map(requirementLabel);
  if (options.flexibleOnly) required.push("no moderation flag");
  if (needs.budget !== null && needs.budget > 0) {
    required.push((needs.budgetInclusive ? "up to " : "under ") + money(needs.budget) + " per request");
  }
  if (needs.tokenNeeds.context !== null) required.push(number.format(needs.context) + " context tokens");
  if (needs.askForOutputLimit) required.push(number.format(needs.outputTokens) + " output tokens");
  if (needs.tokenNeeds.input !== null) required.push(number.format(needs.inputTokens) + " input tokens");
  const summary = [];
  if (required.length) summary.push("Requires " + required.join(", ") + ".");
  if (needs.soft.length) summary.push("Prefers " + needs.soft.map(requirementLabel).join(", ") + ".");
  return summary.join(" ");
}

function scoreText(record) {
  return number.format(record.score) + (record.metric ? " " + record.metric : "%");
}

function renderPriceComparison(pair, needs, topic, recordFor, published) {
  const panel = byId("price-comparison");
  const content = byId("price-comparison-results");
  panel.hidden = !pair?.free && !pair?.paid;
  if (panel.hidden) {
    content.replaceChildren();
    return;
  }
  const { free, paid, freeExtras, paidExtras } = pair;
  const rows = [element("p", "small subtle", "Top listings for this task using Quality. Prices are estimated per request.")];
  for (const [label, model] of [["Free", free], ["Paid", paid]]) {
    const row = element("p", "small");
    row.append(element("strong", "", label + " · "));
    if (model) {
      const source = modelLink(model);
      row.append(source ? link(model.name, source) : model.name,
        " · " + money(estimate(model, needs.inputTokens, needs.outputTokens)));
    } else {
      row.append("No listing meets these requirements.");
    }
    rows.push(row);
  }
  if (free && paid) {
    const freeScore = recordFor(free);
    const paidScore = recordFor(paid);
    const evidence = element("p", "small subtle");
    if (freeScore && paidScore && freeScore.benchmark === paidScore.benchmark && freeScore.metric === paidScore.metric) {
      const sample = record => record.sampleSize ? " on " + number.format(record.sampleSize) + " questions" : "";
      evidence.append(freeScore.benchmark + " · Free " + scoreText(freeScore) + sample(freeScore) +
        " · Paid " + scoreText(paidScore) + sample(paidScore) + ".");
      if (!freeScore.sampleSize && !paidScore.sampleSize) {
        const difference = Number(Math.abs(paidScore.score - freeScore.score).toFixed(2));
        if (difference) {
          evidence.append(" " + (paidScore.score > freeScore.score ? "Paid" : "Free") + " scored " +
            number.format(difference) + (paidScore.metric ? " " + paidScore.metric : " percentage points") + " higher.");
        }
      }
    } else if (published?.state === "loading") {
      evidence.textContent = "Checking published scores for both listings…";
    } else if (published?.state === "unavailable") {
      evidence.textContent = "The benchmark source is unavailable right now.";
    } else {
      const available = [[freeScore, "Free"], [paidScore, "Paid"]].flatMap(([record, label]) =>
        record ? [label + " · " + record.benchmark + " · " + scoreText(record) + "."] : []);
      evidence.textContent = [...available, "A shared task benchmark is unavailable for these listings."].join(" ");
    }
    if (freeScore || paidScore) {
      const source = evidenceTopics[topic];
      evidence.append(" ", link(source.source, source.link));
    }
    rows.push(evidence);
    for (const [key, label] of [["context", "Context window"], ["maxOutput", "Max output"]]) {
      if (Number.isFinite(free[key]) && Number.isFinite(paid[key]) && free[key] !== paid[key]) {
        rows.push(element("p", "small subtle", label + " · " + number.format(free[key]) +
          " free vs " + number.format(paid[key]) + " paid tokens (provider listings)."));
      }
    }
    for (const [label, extras] of [["Free", freeExtras], ["Paid", paidExtras]]) {
      if (extras.length) {
        rows.push(element("p", "small subtle", label + " lists additional requested preferences · " +
          extras.map(requirementLabel).join(", ") + "."));
      }
    }
  }
  if (needs.includesMedia) rows.push(element("p", "small subtle", "Media charges are separate."));
  if (free?.outputIncludesReasoning || paid?.outputIncludesReasoning) {
    rows.push(element("p", "small subtle", "Output tokens include billed thinking tokens."));
  }
  content.replaceChildren(...rows);
}

function renderComparison() {
  const options = state.comparison ?? formOptions();
  const models = allModels();
  const needs = analyzeTask(agentPlan?.task === options.task ? { ...options, task: options.task + "; " + agentPlan.extra } : options);
  const topic = taskEvidenceTopic(options.task, needs);
  const published = !needs.specialty && topic !== "code-video" && Object.hasOwn(evidenceTopics, topic)
    ? checkEvidence("/api/task-evidence?topic=" + topic, options) : null;
  const { recordFor, evidenceRank } = comparisonEvidence(topic, published?.data);
  const hasEvidence = model => Boolean(recordFor(model));
  const matchSummary = describeMatch(needs, options);
  const gateway = benchmarkOnly.checked ? benchmarkGateway.value : "";
  const benchmarkable = rankModels(models.filter(model => canBenchmark(model) && (!gateway || model.source === gateway)), options, needs, evidenceRank);
  const ranked = benchmarkOnly.checked ? benchmarkable : rankModels(models, options, needs, evidenceRank);
  const selected = ranked.slice(0, 3);
  setBenchmarkModels(selected, benchmarkable.length > 0);
  const results = byId("results");
  const orderMessage = byId("result-order");
  const estimateNote = byId("estimate-note");
  estimateNote.hidden = selected.length === 0;
  const pair = options.task && !needs.specialty && !benchmarkOnly.checked
    ? freePaidComparison(models, options, needs, evidenceRank) : null;
  renderPriceComparison(pair, needs, topic, recordFor, published);

  if (needs.specialty) {
    const message = element("p", "panel empty", "This comparison prices text requests. ");
    const discover = element("a", "source-link", "Search Discover for " + needs.specialty);
    discover.href = "#discover";
    discover.addEventListener("click", () => {
      location.hash = "discover";
      byId("niche-query").value = needs.specialty;
      void searchNiche(needs.specialty);
    });
    message.append(discover, ".");
    results.replaceChildren(message);
    orderMessage.textContent = "Specialized task: " + needs.specialty + ".";
    return;
  }
  if (!selected.length) {
    const hasFreshPrices = state.catalog.some(model => hasCurrentPrice(model));
    const noMatch = benchmarkOnly.checked ? "No model with a free benchmark route meets these requirements." :
      "No model with current pricing has all of these requirements listed.";
    const message = hasFreshPrices ? noMatch :
      "Refresh the catalog to compare models with current prices.";
    results.replaceChildren(element("p", "panel empty", message));
    const mediaBudget = needs.includesMedia && needs.budget !== null ?
      "A media task with a budget needs a listed free option because media charges are separate." : "";
    orderMessage.textContent = [hasFreshPrices ? "No confirmed match." : "Waiting for current pricing.", matchSummary, mediaBudget]
      .filter(Boolean).join(" ");
    return;
  }

  const order = {
    cost: "Ordered by estimated token cost, with free options first.",
    speed: selected.some(model => model.firstTokenMs) ?
      "Ordered by published time to first token where available, then by estimated cost." :
      "No published speed data for these settings. Showing models by estimated cost, with free options first.",
    quality: "Ordered by listed task capabilities and published evidence where available, then by cost."
  };
  const orderParts = [matchSummary, needs.soft.length ? "Optional matches come first." : "", order[options.priority]];
  const cost = model => estimate(model, needs.inputTokens, needs.outputTokens);
  const firstCost = cost(selected[0]);
  if (options.priority === "cost" && firstCost !== null && selected.slice(1).some(model => cost(model) === firstCost)) {
    orderParts.push("Some estimates are tied.");
  }
  if (selected.some(model => model.source === "custom")) orderParts.push("Custom rates are user entered.");
  orderMessage.textContent = orderParts.filter(Boolean).join(" ");

  const comparison = element("div", "panel comparison");
  comparison.setAttribute("aria-label", "Model cost and capabilities");
  const publishedOffers = ranked[0].source === "custom" ? ranked : ranked.filter(model => model.source !== "custom");
  const minimum = publishedOffers.reduce((best, model) => Math.min(best, cost(model) ?? Infinity), Infinity);
  selected.forEach((model, index) => {
    const highlight = index === 0 && options.priority === "cost" && firstCost === minimum;
    const record = recordFor(model);
    const hub = !record && topic !== "code-video" && model.source !== "custom" && modelIdPattern.test(model.hubId ?? "") && !model.hubId.includes(":") &&
      modelLink({ id: model.hubId, source: "huggingface" }) ?
      checkEvidence("/api/model-evidence?" + new URLSearchParams({ id: model.hubId, topic }), options) : null;
    const label = record || hub?.data.length ? "Published evaluation" : "Untested";
    comparison.append(resultCard(model, options, needs, highlight ? "Lowest estimated token cost · " + label.toLowerCase() : label,
      highlight, { topic, published, hub, record }));
  });
  results.replaceChildren(comparison);
  const notes = ["Estimates use " + number.format(needs.inputTokens) + " input and " +
    number.format(needs.outputTokens) + " output tokens, plus any listed base request fee."];
  if (selected.some(model => model.outputIncludesReasoning)) notes.push("Output tokens include billed thinking tokens.");
  if (needs.includesMedia) notes.push("Media charges are separate.");
  if (selected.some(model => model.maxOutput == null)) notes.push("Some output limits are unlisted.");
  if (needs.hard.some(feature => ["json", "schema", "tools"].includes(feature)) && selected.some(model => model.source === "openrouter")) {
    notes.push("On OpenRouter, enable require_parameters so requests use a compatible endpoint. Its rate may differ.");
  } else {
    notes.push("Provider choice, extra charges and rate limits can affect what you pay.");
  }
  estimateNote.textContent = notes.join(" ");
  if (selected.some(hasEvidence)) {
    const source = evidenceTopics[topic];
    estimateNote.append(" " + source.scope);
    if (source.method) estimateNote.append(" ", link("Benchmark method", source.method));
  }
}

function row(title, detail, actions, extra) {
  const node = element("li");
  const text = element("div");
  text.append(element("strong", "", title), element("p", "small subtle", detail));
  if (extra) text.append(extra);
  const controls = element("div", "row-actions");
  controls.append(...actions);
  node.append(text, controls);
  return node;
}

function catalogHighlights(model) {
  const facts = [];
  if (model.inputs?.length) facts.push("Inputs · " + model.inputs.join(", "));
  if (model.outputs?.length) facts.push("Outputs · " + model.outputs.join(", "));
  if (model.context) facts.push("Context window · " + number.format(model.context) + " tokens");
  if (model.maxOutput) facts.push("Max output · " + number.format(model.maxOutput) + " tokens");
  if (model.parameters?.includes("tools")) facts.push("Tool calling");
  if (model.parameters?.includes("structured_outputs")) facts.push("Structured JSON output");
  if (Number.isFinite(model.codeVideoElo)) {
    facts.push("Code to Video · " + number.format(model.codeVideoElo) + " Elo (OpenRouter)");
  }
  if (!facts.length && !model.description) return null;
  const details = element("details", "model-highlights");
  const summary = element("summary", "small", "Model highlights");
  summary.setAttribute("aria-label", "Model highlights for " + model.name);
  details.append(summary);
  if (facts.length) details.append(element("p", "small subtle", facts.join(" • ")));
  if (model.description) details.append(element("p", "small subtle", "Provider description · " + model.description));
  return details;
}

function renderCatalog() {
  const models = allModels();
  byId("catalog-count").textContent = models.length ? "(" + number.format(models.length) + " listings)" : "";
  if (!catalogPanel.open) return;
  const filter = byId("catalog-filter").value.toLowerCase().trim();
  const terms = filter.split(/\s+/).filter(Boolean);
  const matches = models.filter(model => {
    const searchable = [model.name, model.id, model.provider, ...(model.inputs ?? []), ...(model.outputs ?? [])].join(" ").toLowerCase();
    return terms.every(term => searchable.includes(term));
  }).sort((a, b) => Number(b.free && hasCurrentPrice(b)) - Number(a.free && hasCurrentPrice(a)) || a.name.localeCompare(b.name));
  const rows = matches.slice(0, state.catalogLimit).map(model => {
    const href = modelLink(model);
    const actions = href ? [link("View source", href)] : [];
    actions.push(savedAction(model));
    return row(model.name, model.provider + " · " + priceText(model), actions, catalogHighlights(model));
  });
  byId("catalog-list").replaceChildren(...(rows.length ? rows : [element("li", "subtle", "No models to show.")]));
  byId("catalog-more").hidden = matches.length <= state.catalogLimit;
}

function renderWatchlist() {
  const content = byId("watchlist-content");
  if (!state.watchlist.length) {
    content.replaceChildren(element("p", "subtle", "Your watchlist is empty. Use Watch model to save one."));
    return;
  }
  const list = element("ul", "model-list");
  list.append(...state.watchlist.map(model => {
    const href = modelLink(model);
    const actions = href ? [link("View source", href)] : [];
    actions.push(action("Log test", () => openNote(model.name)), action("Remove", () => {
      setSaved(model, false);
      renderWatchlist();
      renderComparison();
      renderCatalog();
    }));
    return row(model.name, model.provider, actions);
  }));
  content.replaceChildren(list);
}

function renderNotebook() {
  const content = byId("notebook-content");
  if (!state.notes.length) {
    content.replaceChildren(element("p", "subtle", "No tests recorded yet."));
    return;
  }
  content.replaceChildren(...state.notes.map(note => {
    const article = element("article", "saved-note");
    const description = element("div");
    description.append(element("h3", "", note.model),
      element("p", "small subtle", note.outcome + " · " + new Date(note.created).toLocaleDateString()),
      element("p", "", note.task));
    if (note.text) description.append(element("p", "subtle", note.text));
    article.append(description, action("Remove", () => {
      const next = state.notes.filter(item => item.id !== note.id);
      if (!write("notes", next)) {
        status("note-status", "Could not remove this test in this browser.", true);
        return;
      }
      state.notes = next;
      status("note-status", "Test removed.");
      renderNotebook();
    }));
    return article;
  }));
}

function renderCustom() {
  byId("custom-list").replaceChildren(...state.custom.map(model => row(model.name, model.provider, [action("Remove", () => {
    const next = state.custom.filter(item => item.id !== model.id);
    if (!write("custom", next)) {
      status("custom-status", "Could not remove this model in this browser.", true);
      return;
    }
    state.custom = next;
    status("custom-status", "Removed " + model.name + ".");
    renderCustom();
    renderComparison();
    renderCatalog();
  })])));
}

function formatCatalogTime() {
  const time = new Date(state.fetchedAt);
  return Number.isFinite(time.getTime()) ? checkedTime.format(time) : "time unknown";
}

async function getData(url, options = {}) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const payload = await response.json();
  if (!response.ok || !Array.isArray(payload?.data)) throw new Error(payload?.error || "Could not load data.");
  return payload;
}

async function refreshCatalog(manual = false) {
  if (state.loadingCatalog) return;
  state.loadingCatalog = true;
  refreshButton.disabled = true;
  status("catalog-status", "Checking provider catalogs…");
  try {
    const listingKey = model => model.source + ":" + model.id;
    const previous = new Set(state.catalog.map(listingKey));
    const previousSources = new Set(state.catalog.map(model => model.source));
    const result = await getData("/api/catalog");
    state.catalog = result.data;
    state.fetchedAt = result.fetchedAt;
    write("catalog", result);
    const added = state.catalog.filter(model => !previous.has(listingKey(model))).length;
    const sources = result.sources?.filter(source => source.status === "ok").map(source => source.name) ?? [];
    const unavailable = result.sources?.filter(source => source.status !== "ok").map(source => source.name) ?? [];
    const sameSources = !unavailable.length && (result.sources ?? []).every(source => previousSources.has(source.id));
    const update = manual && previous.size && sameSources ? " · " + added + (added === 1 ? " new listing" : " new listings") : "";
    const summary = number.format(result.modelCount ?? state.catalog.length) + " models · " +
      number.format(state.catalog.length) + " listings · Checked " + formatCatalogTime();
    status("catalog-status", summary + update + (sources.length ? " · " + sources.join(", ") : "") +
      (unavailable.length ? " · Unavailable: " + unavailable.join(", ") : ""), unavailable.length > 0);
    renderComparison();
    renderCatalog();
    if (!byId("discover-page").hidden) renderNiche();
  } catch {
    const suffix = state.catalog.length ? " Showing the catalog from " + formatCatalogTime() + "." : " Try Check for new models again.";
    status("catalog-status", "Couldn’t reach the provider catalogs." + suffix, true);
    renderComparison();
    renderCatalog();
  } finally {
    state.loadingCatalog = false;
    refreshButton.disabled = false;
  }
}

const agentRun = byId("agent-run");
let activeRequest = null;
function clearAgent() {
  activeRequest?.abort();
  activeRequest = null;
  agentRun.disabled = false;
  agentPlan = null;
  status("agent-status", "");
}
byId("task").addEventListener("input", clearAgent);
agentRun.addEventListener("click", async () => {
  const task = byId("task").value.trim();
  const key = byId("agent-key").value.trim();
  if (!task || !key) return status("agent-status", "Enter a task and an OpenRouter key first.", true);
  if (!compareForm.reportValidity()) return;
  clearAgent();
  const controller = new AbortController();
  activeRequest = controller;
  agentRun.disabled = true;
  status("agent-status", "Reading your task…");
  try {
    const plan = await planSearch(task, key, AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]));
    if (activeRequest !== controller) return;
    agentPlan = { ...plan, task };
    markComparison();
    status("agent-status", plan.explanation + (plan.extra ? " Search criteria: " + plan.extra + "." : ""));
  } catch (error) {
    if (activeRequest === controller) status("agent-status", error instanceof SyntaxError ? "The agent returned an unreadable search. Try again." : error.message, true);
  } finally {
    if (activeRequest === controller) {
      activeRequest = null;
      agentRun.disabled = false;
    }
  }
});
compareForm.addEventListener("submit", event => {
  event.preventDefault();
  clearAgent();
  markComparison();
  byId("results-title").focus();
});
compareForm.addEventListener("change", event => {
  if (["checkbox", "radio"].includes(event.target.type)) markComparison();
  byId("flexible-help").hidden = !byId("flexible-only").checked;
});
byId("example").addEventListener("click", () => {
  clearAgent();
  byId("task").value = "Extract invoice fields from an image and return JSON.";
  markComparison();
  byId("task").focus();
});
refreshButton.addEventListener("click", () => refreshCatalog(true));
catalogPanel.addEventListener("toggle", renderCatalog);
byId("catalog-filter").addEventListener("input", () => {
  state.catalogLimit = 20;
  renderCatalog();
});
byId("catalog-more").addEventListener("click", () => {
  state.catalogLimit += 20;
  renderCatalog();
});

const nicheMore = element("button", "button secondary", "Show more models");
nicheMore.type = "button";
nicheMore.hidden = true;
byId("niche-list").after(nicheMore);

function nicheRow(model, pricedModels) {
  const item = { ...model, name: model.id, provider: "Hugging Face Hub", source: "huggingface" };
  const href = modelLink(item);
  const priced = pricedModels.get(model.id.toLowerCase());
  const details = [
    model.task?.replaceAll("-", " "),
    model.downloads === null ? null : number.format(model.downloads) + " downloads",
    model.gated ? "Gated" : null,
    priced ? "Published price · " + priced.provider : "No current API price found",
    model.topics?.[0]
  ].filter(Boolean).join(" · ");
  const controls = href ? [link("View model card", href)] : [];
  if (priced) {
    const source = modelLink(priced);
    if (source) controls.push(link("View pricing", source));
  }
  controls.push(savedAction(item));
  return row(model.id, details, controls);
}

function renderNiche() {
  const browsing = state.nicheQuery === null;
  const models = browsing ? state.starter?.data.slice(0, state.starterLimit) ?? [] : [...state.nicheModels.values()];
  const prices = new Map();
  for (const model of state.catalog) {
    if (!model.hubId || !model.comparable || !hasCurrentPrice(model)) continue;
    const id = model.hubId.toLowerCase();
    if (!prices.has(id) || model.free) prices.set(id, model);
  }
  byId("niche-list").replaceChildren(...models.map(model => nicheRow(model, prices)));
  nicheMore.hidden = browsing ? !(state.starter?.data.length > state.starterLimit) : !Object.keys(state.nicheNext).length;
}

async function loadStarter() {
  if (state.starterLoading) return;
  state.starterLoading = true;
  status("niche-status", "Loading niche model suggestions…");
  try {
    state.starter = await getData("/niche-starter.json");
    if (state.nicheQuery !== null) return;
    renderNiche();
    status("niche-status", number.format(state.starter.data.length) +
      " niche repositories across " + state.starter.topics.length + " topics. Search to find more.");
  } catch {
    if (state.nicheQuery === null) status("niche-status", "Search for models by name, language, or task.");
  } finally {
    state.starterLoading = false;
  }
}

async function searchNiche(query, more = false) {
  state.nicheRequest?.abort();
  const controller = new AbortController();
  state.nicheRequest = controller;
  if (!more) {
    state.nicheQuery = query;
    state.nicheModels.clear();
    state.nicheNext = {};
    renderNiche();
  }
  nicheMore.disabled = true;
  status("niche-status", "Searching Hugging Face…");
  const params = new URLSearchParams({ query });
  if (more) {
    if (state.nicheNext.name) params.set("nameCursor", state.nicheNext.name);
    if (state.nicheNext.tag) params.set("tagCursor", state.nicheNext.tag);
  }
  try {
    const result = await getData("/api/niche?" + params, { signal: controller.signal });
    if (state.nicheRequest !== controller) return;
    result.data.forEach(model => state.nicheModels.set(model.id.toLowerCase(), model));
    state.nicheNext = result.next ?? {};
    renderNiche();
    const count = state.nicheModels.size;
    const summary = count ? number.format(count) + (count === 1 ? " model shown." : " models shown.") :
      "No models found. Try another search term.";
    status("niche-status", summary + (result.partial ? " Some results could not be loaded." : ""), result.partial);
  } catch (error) {
    if (!controller.signal.aborted) status("niche-status", error.message, true);
  } finally {
    if (state.nicheRequest === controller) nicheMore.disabled = false;
  }
}

byId("niche-form").addEventListener("submit", event => {
  event.preventDefault();
  const term = byId("niche-query").value.trim();
  if (term.length < 2) {
    status("niche-status", "Enter at least two characters.", true);
    return;
  }
  void searchNiche(term);
});

byId("niche-query").addEventListener("input", event => {
  if (event.target.value.trim() || state.nicheQuery === null) return;
  state.nicheRequest?.abort();
  state.nicheRequest = null;
  nicheMore.disabled = false;
  state.nicheQuery = null;
  state.nicheNext = {};
  renderNiche();
  if (state.starter) {
    status("niche-status", number.format(state.starter.data.length) +
      " niche repositories across " + state.starter.topics.length + " topics. Search to find more.");
  } else {
    void loadStarter();
  }
});

nicheMore.addEventListener("click", () => {
  if (state.nicheQuery !== null) {
    void searchNiche(state.nicheQuery, true);
    return;
  }
  state.starterLimit += 12;
  renderNiche();
});

byId("custom-form").addEventListener("submit", event => {
  event.preventDefault();
  const name = byId("custom-name").value.trim();
  const provider = byId("custom-provider").value.trim();
  if (!name || !provider) {
    status("custom-status", "Enter a model name and provider.", true);
    return;
  }
  const parsePrice = id => Number.isFinite(byId(id).valueAsNumber) ? byId(id).valueAsNumber / 1000000 : null;
  const input = parsePrice("custom-input");
  const output = parsePrice("custom-output");
  const model = {
    id: crypto.randomUUID(), name, provider, source: "custom", input, output, request: 0,
    free: input === 0 && output === 0, context: null, maxOutput: null,
    inputs: [], outputs: [], parameters: [], moderated: null
  };
  const next = [model, ...state.custom];
  if (!write("custom", next)) {
    status("custom-status", "Could not save this model in this browser.", true);
    return;
  }
  state.custom = next;
  event.target.reset();
  status("custom-status", "Added " + model.name + " to the catalog.");
  renderCustom();
  renderComparison();
  renderCatalog();
});

byId("notebook-form").addEventListener("submit", event => {
  event.preventDefault();
  const model = byId("note-model").value.trim();
  const task = byId("note-task").value.trim();
  if (!model || !task) {
    status("note-status", "Enter a model name and what you tested.", true);
    return;
  }
  const note = {
    id: crypto.randomUUID(), model, task, outcome: byId("note-outcome").value,
    text: byId("note-text").value.trim(), created: new Date().toISOString()
  };
  const next = [note, ...state.notes];
  if (!write("notes", next)) {
    status("note-status", "Could not save this test in this browser.", true);
    return;
  }
  state.notes = next;
  event.target.reset();
  status("note-status", "Test saved.");
  renderNotebook();
});

document.querySelector(".skip-link").addEventListener("click", event => {
  event.preventDefault();
  byId("main").focus();
});
window.addEventListener("hashchange", page);
page();
markComparison();
renderCustom();
renderCatalog();
refreshCatalog();

const refreshInterval = 15 * 60 * 1000;
function refreshWhenVisible() {
  if (!document.hidden && (!state.fetchedAt || Date.now() - Date.parse(state.fetchedAt) >= refreshInterval)) {
    refreshCatalog();
  }
}
setInterval(refreshWhenVisible, refreshInterval);
document.addEventListener("visibilitychange", refreshWhenVisible);
