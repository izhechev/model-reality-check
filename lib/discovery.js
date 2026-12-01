import { languageCode } from "../public/languages.js";

export const hubURL = "https://huggingface.co/api/models";
export const discoveryPageSize = 30;

function simplify(query) {
  return query.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

const tasks = new Map([
  ["speech recognition", "automatic-speech-recognition"], ["speech to text", "automatic-speech-recognition"],
  ["asr", "automatic-speech-recognition"], ["text to speech", "text-to-speech"], ["tts", "text-to-speech"],
  ["speech synthesis", "text-to-speech"], ["image generation", "text-to-image"],
  ["video generation", "text-to-video"], ["reranking", "text-ranking"],
  ["embeddings", "feature-extraction"], ["sentence similarity", "sentence-similarity"],
  ["ocr", "image-to-text"], ["image to text", "image-to-text"], ["translation", "translation"],
  ["document qa", "document-question-answering"], ["document question answering", "document-question-answering"],
  ["sentiment analysis", "text-classification"], ["named entity recognition", "token-classification"],
  ["ner", "token-classification"], ["summarization", "summarization"], ["text generation", "text-generation"]
]);
for (const tag of tasks.values()) tasks.set(tag, tag);

export function discoveryFilter(query) {
  const term = simplify(query);
  const exactLanguage = languageCode(term);
  if (exactLanguage) return { filter: exactLanguage };
  if (tasks.has(term)) return { pipeline_tag: tasks.get(term) };
  for (const [label, tag] of tasks) {
    if (!term.endsWith(" " + label)) continue;
    const language = languageCode(term.slice(0, -(label.length + 1)));
    if (language) return { filter: language, pipeline_tag: tag };
  }
  const llmLanguage = term.endsWith(" llm") ? languageCode(term.slice(0, -4)) : null;
  return llmLanguage ? { filter: llmLanguage, pipeline_tag: "text-generation" } : null;
}

export function hubQuery(parameters, limit = discoveryPageSize, cursor = null) {
  const url = new URL(hubURL);
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("sort", "downloads");
  url.searchParams.set("direction", "-1");
  for (const field of ["pipeline_tag", "downloads", "gated"]) url.searchParams.append("expand", field);
  if (cursor) url.searchParams.set("cursor", cursor);
  return url;
}

export function validCursor(cursor) {
  return typeof cursor === "string" && cursor.length > 0 && cursor.length <= 2048 && /^[A-Za-z0-9_/+=-]+$/.test(cursor);
}

export function hubNextCursor(header) {
  const next = header?.match(/<([^>]+)>\s*;\s*rel="next"/)?.[1];
  if (!next) return null;
  try {
    const url = new URL(next);
    if (url.origin + url.pathname !== hubURL) return null;
    const cursor = url.searchParams.get("cursor");
    return validCursor(cursor) ? cursor : null;
  } catch {
    return null;
  }
}
