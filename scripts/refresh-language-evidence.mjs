import { writeFile } from "node:fs/promises";
import { catalogSources, identifyModels, normalizeOffers, validModelId } from "../lib/catalog.js";

async function read(url) {
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(12000) });
  if ((response.status >= 300 && response.status < 400) || [401, 403, 404].includes(response.status)) return null;
  if (!response.ok) throw new Error("Catalog returned " + response.status + " at " + url);
  return response.json();
}

const sources = await Promise.all(catalogSources.map(async source => {
  const listing = await read(source.url);
  if (!Array.isArray(listing?.data)) throw new Error("Could not read " + source.name);
  return normalizeOffers(source.id, listing.data);
}));
const ids = new Map();
for (const offer of identifyModels(sources.flat())) {
  if (offer.comparable && validModelId(offer.hubId)) {
    const key = offer.hubId.toLowerCase();
    if (!ids.has(key)) ids.set(key, offer.hubId);
  }
}

const queue = ids.entries();
const records = new Map();
async function collect() {
  for (const [key, id] of queue) {
    const url = new URL("https://huggingface.co/api/models/" + id);
    url.searchParams.append("expand", "cardData");
    url.searchParams.append("expand", "sha");
    const metadata = await read(url);
    if (metadata?.id?.toLowerCase() !== key || !validModelId(metadata.id) || !/^[a-f0-9]{40}$/i.test(metadata.sha)) continue;
    const field = metadata.cardData?.language;
    const items = Array.isArray(field) ? field : [field];
    const languages = [...new Set(items.filter(item => typeof item === "string")
      .map(item => item.toLowerCase()).filter(item => /^[a-z]{2,3}$/.test(item) && !["mul", "und", "zxx", "mis"].includes(item)))].sort();
    if (languages.length) records.set(key, { id: metadata.id, sha: metadata.sha, languages });
  }
}

await Promise.all(Array.from({ length: 4 }, () => collect()));
const evidence = {
  checkedAt: new Date().toISOString(),
  data: Object.fromEntries([...records.entries()].sort(([a], [b]) => a.localeCompare(b)))
};
await writeFile(new URL("../lib/language-evidence.json", import.meta.url), JSON.stringify(evidence, null, 2) + "\n");
console.log("Collected language declarations from " + records.size + " of " + ids.size + " linked model cards.");
