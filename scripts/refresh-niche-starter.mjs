import { writeFile } from "node:fs/promises";
import { normalizeDiscovery } from "../lib/catalog.js";
import { discoveryFilter, hubQuery } from "../lib/discovery.js";

const topics = [
  "Bulgarian", "Romanian", "Ukrainian", "Welsh", "Icelandic", "Basque", "Catalan",
  "Swahili", "Amharic", "Yoruba", "Zulu", "Somali", "Bengali", "Tamil", "Telugu",
  "Nepali", "Urdu", "Khmer", "Lao", "Kazakh", "Uzbek", "Georgian", "Armenian",
  "Irish", "Maltese", "Vietnamese", "Cantonese", "Bulgarian text generation",
  "Bulgarian speech recognition", "OCR", "Document question answering", "Speech recognition",
  "Text to speech", "Embeddings", "Sentence similarity", "Translation", "Named entity recognition",
  "Sentiment analysis", "Medical", "Legal", "Finance", "Code"
];
const queue = topics.values();
const buckets = new Map();
const perTopic = 10;

async function collect() {
  for (const topic of queue) {
    const filter = discoveryFilter(topic);
    const exactName = filter?.filter && !filter.pipeline_tag;
    const searches = exactName ? [{ search: topic }, filter] : [filter ?? { search: topic }];
    const rows = [];
    for (const query of searches) {
      const response = await fetch(hubQuery(query, 30), { signal: AbortSignal.timeout(15000), redirect: "error" });
      if (!response.ok) throw new Error("Hugging Face returned " + response.status + " for " + topic);
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Invalid model list for " + topic);
      rows.push(...data);
    }
    const unique = normalizeDiscovery(rows);
    if (!unique.length) throw new Error("No results for " + topic);
    buckets.set(topic, unique);
  }
}

await Promise.all(Array.from({ length: 3 }, () => collect()));

const models = new Map();
const topicPages = topics.map(topic => ({ topic, candidates: buckets.get(topic) }));
for (let index = 0; index < perTopic; index += 1) {
  for (const { topic, candidates } of topicPages) {
    const candidate = candidates[index];
    if (!candidate) continue;
    const key = candidate.id.toLowerCase();
    if (models.has(key)) models.get(key).topics.push(topic);
    else models.set(key, { ...candidate, topics: [topic] });
  }
}
const snapshot = {
  source: "Hugging Face Hub",
  fetchedAt: new Date().toISOString(),
  topics,
  data: Array.from(models.values())
};
await writeFile(new URL("../public/niche-starter.json", import.meta.url), JSON.stringify(snapshot) + "\n");
console.log("Saved " + models.size + " distinct model repositories across " + topics.length + " topics.");
