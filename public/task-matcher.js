import { languageLabel, languageNamePrefix } from "./languages.js";

const features = {
  image: "image input",
  pdf: "PDF input",
  file: "file input",
  docx: "DOCX input",
  xlsx: "XLSX input",
  audio: "audio input",
  video: "video input",
  json: "JSON output",
  schema: "JSON schema",
  tools: "tool calling",
  free: "a free listing"
};

export const mediaRequirements = new Set(["image", "pdf", "file", "docx", "xlsx", "audio", "video"]);

const featureTerms = {
  image: /\b(?:images?|photos?|screenshots?|pictures?|scans?|scanned|vision|ocr|png|jpe?g)\b/g,
  pdf: /\bpdfs?\b/g,
  file: /\b(?:file uploads?|attached files?|uploaded files?|documents? (?:as|from) files?|files? input)\b/g,
  docx: /\bdocx\b/g,
  xlsx: /\bxlsx\b/g,
  audio: /\b(?:audio(?: files?| input)?|voice notes?|recordings?|mp3|wav)\b/g,
  video: /\b(?:video(?: files?| input)?|clips?|mp4)\b/g,
  json: /\b(?:json(?:\s+(?:mode|output|object))?|structured output)\b/g,
  schema: /\b(?:json schema|schema[- ](?:validated|constrained) output|strict structured output)\b/g,
  tools: /\b(?:tool (?:calls?|calling|use)|function (?:calls?|calling)|call (?:an? |external )?(?:tools?|functions?))\b/g,
  free: /\b(?:free tier|free models? only|free only|free to use|zero cost|zero budget|no(?: paid (?:models?|apis?)| cost| budget)|(?:must be|only use|need) (?:a )?free(?: models?| apis?)?)\b/g
};

const optional = /\b(?:prefer(?:s|red|ably)?|optional|nice to have|ideally|a plus|bonus|if possible|would be nice)\b/;
const required = /\b(?:must|need(?:s|ed)?|require(?:s|d)?|mandatory|only|strict)\b/;
const negative = /\b(?:no|without|avoid|skip|never|don['’]t|do not|doesn['’]t (?:need|require)|not (?:required|needed|necessary)|unnecessary|not using)\b/;
const outputVerb = /\b(?:return|produce|output|respond|reply|emit|give|export|generate|format|write|reply with)\b/;
const inputVerb = /\b(?:read|analy[sz]e|extract|parse|inspect|describe|classify|caption|summari[sz]e|review|understand|interpret|accept|process|take|transcribe|handle|upload|attach|from|given|on|using)\b/;
const explicitFeature = /\b(?:supports?|capable of|needs?|requires?|must|has to|can use|compatible with|only)\b/;
const animationTarget = /\b(?:animat(?:e|ion|ions|ed)|videos?|motion graphics|mp4|tiktok|teaser|screencast)\b/;
const animationCode = /\b(?:code[- ]to[- ]video|(?:three|p5)\.js|ffmpeg|remotion|hyperframes|manim|(?:html|javascript) canvas|(?:code|programmatically)\s+(?:the|an?|this|my)\b|(?:write|generate|provide|return|render|create|build|make|use|using|with|in|by)\s+(?:[\w.-]+\s+){0,5}(?:code|javascript|typescript|python)\b)/;
const renderMedia = new Set(["image", "audio", "video"]);
const mediaInspection = /\b(?:read|analy[sz]e|extract|parse|inspect|describe|classify|caption|summari[sz]e|review|understand|interpret|accept|process|transcribe|handle|look at)\s+(?:(?:the|a|an|this|these|my|our|attached|uploaded|provided|reference|original|from|frames|data|of|and|or|\d+[- ]second)\s+)*$/;

const specialtyRules = [
  ["image generation", /\b(?:text[- ]to[- ]image|image generation|(?:generate|create|draw|render|make)\s+(?:(?:an?|the|new|original)\s+)?(?:images?|pictures?|illustrations?|logos?)(?![a-z]|\s+(?:description|caption|analysis|prompt)))\b/],
  ["video generation", /\b(?:text[- ]to[- ]video|video generation|(?:generate|create|render|make)\s+(?:(?:an?|the|new)\s+)?(?:videos?|animations?))\b/],
  ["speech synthesis", /\b(?:text[- ]to[- ]speech|speech synthesis|(?:generate|produce|create|return|output)\s+(?:(?:an?|the|new)\s+)?(?:audio|speech|a voiceover|voiceovers?))\b/],
  ["speech recognition", /\b(?:speech[- ]to[- ]text|automatic speech recognition|(?:transcribe|transcription of)\s+(?:(?:an?|the|this|these|my)\s+)?(?:audio|voice notes?|recordings?|podcasts?|interviews?))\b/],
  ["embeddings", /\b(?:text embeddings?|embedding models?|(?:generate|create|return|compute)\s+(?:vector\s+)?embeddings?|feature extraction)\b/],
  ["reranking", /\b(?:rerank(?:ing)?|re[- ]rank)\s+(?:(?:the|my|these)\s+)?(?:search results?|documents?|passages?|candidates?)\b/]
];

const numberToken = String.raw`([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?\s*[km]?)`;
const tokenPatterns = {
  input: new RegExp(numberToken + String.raw`\s+(?:(?:input|prompt)\s+tokens?|tokens?\s+(?:of|in)\s+(?:input|prompt))\b|\b(?:input|prompt)(?:\s+(?:length|tokens?|size))?\s*(?:of|:|=|at least|up to)\s*` + numberToken + String.raw`\s*(?:tokens?)?\b`, "g"),
  output: new RegExp(numberToken + String.raw`\s+(?:(?:output|completion|response)\s+tokens?|tokens?\s+(?:of|in)\s+(?:output|completion|response))\b|\b(?:output|completion|response)(?:\s+(?:length|tokens?|size))?\s*(?:of|:|=|at least|up to)\s*` + numberToken + String.raw`\s*(?:tokens?)?\b`, "g"),
  context: new RegExp(numberToken + String.raw`\s*(?:[- ]token\s+|\s+tokens?\s+)?context(?:\s+window)?\b|\bcontext(?:\s+window)?\s*(?:of|:|=|at least|up to)\s*` + numberToken + String.raw`\s*(?:tokens?)?\b`, "g")
};
const budgetPattern = /(?:\$\s*([\d]+(?:\.[\d]+)?|\.[\d]+)|([\d]+(?:\.[\d]+)?)\s*usd\b|([\d]+(?:\.[\d]+)?)\s*(?:us\s+)?cents?\b)\s*(?:\/\s*|(?:or less\s+)?(?:per|a)\s+)(?:requests?|calls?|runs?)\b/g;

function fragments(text) {
  return text.normalize("NFKC").toLowerCase().replace(/[‐‑–—]/g, "-")
    .split(/(?:[;\n]+|[.!?](?=\s|$)|\b(?:but|however|whereas)\b|,\s*(?=(?:no|without|must|prefer|only|optional|just|instead|return|respond|write|output|summari[sz]e|extract)\b)|\band\s+(?=(?:then\b|no\b|without\b|don['’]t\b|do not\b|must\b|prefer\b|return\b|respond\b|write\b|output\b)))/)
    .map(clause => clause.trim()).filter(Boolean);
}

function mode(clause, start, end) {
  const before = clause.slice(0, start);
  const after = clause.slice(end);
  if (negative.test(before) || /^\s*(?:is|are)?\s*(?:not required|not needed|unnecessary)\b/.test(after)) return "ignore";
  if (required.test(before) && !optional.test(before)) return "hard";
  if (optional.test(before) || /^\s*(?:is|are|would be)?\s*(?:optional|a plus|nice to have|if possible)\b/.test(after)) return "soft";
  return "hard";
}

function meaningful(feature, clause, index, word) {
  const before = clause.slice(0, index);
  const tail = clause.slice(index + word.length);
  const bareFeature = !before.trim() && /^\s*(?:$|is|only|and|optional|would|nice|input|support|required)/.test(tail);
  if (feature === "free") return true;
  if (feature === "tools") return !/\b(?:explain|describe|define|what is)\s*(?:the\s+)?$/.test(before);
  if (feature === "json" || feature === "schema") {
    if (/\b(?:about|of|from|explain(?:ing)?|define|compare|parse|read|validate|inspect|ingest)\s*(?:(?:an?|the|this|incoming|existing|uploaded)\s+)*$/.test(before)) return false;
    return outputVerb.test(before) || explicitFeature.test(before) || optional.test(before) ||
      /^\s*(?:output|mode|support|required|only|optional)\b/.test(tail) || bareFeature;
  }
  if (feature === "image" && word === "ocr") {
    return !/\b(?:explain|write|describe|define)\b/.test(before) || inputVerb.test(before.replace(/\bdescribe\b/g, ""));
  }
  if (/\babout\s*(?:the\s+)?$/.test(before) || (feature === "video" && /^\s+games?\b/.test(tail))) return false;
  return inputVerb.test(before) || explicitFeature.test(before) || optional.test(before) || bareFeature ||
    /^\s*(?:input|support|required|optional)\b/.test(tail);
}

function needsMediaInput(clause, index, word) {
  const before = clause.slice(0, index);
  const after = clause.slice(index + word.length);
  return /\binput$/.test(word) || /^\s+(?:input|support|required)\b/.test(after) ||
    mediaInspection.test(before) ||
    (/\b(?:attached|uploaded)\s+$/.test(before) && /^.{0,32}\bas (?:a |the )?(?:visual |audio )?reference\b/.test(after));
}

function tokenCount(raw) {
  const value = raw.replace(/[\s,]/g, "");
  const suffix = value.slice(-1);
  const count = Number(suffix === "k" || suffix === "m" ? value.slice(0, -1) : value) *
    (suffix === "k" ? 1000 : suffix === "m" ? 1000000 : 1);
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}

function languageList(text) {
  const languages = [];
  let alternatives = false;
  while (true) {
    const item = languageNamePrefix(text);
    if (!item) break;
    languages.push(item.code);
    const separator = item.rest.match(/^\s*(?:,\s*(?:(and|or)\s+)?|\b(and|or)\s+)/);
    if (!separator) break;
    const rest = item.rest.slice(separator[0].length);
    if (!languageNamePrefix(rest)) break;
    if (separator[1] === "or" || separator[2] === "or") alternatives = true;
    text = rest;
  }
  if (alternatives) return ["language:" + [...new Set(languages)].sort().join("|")];
  return languages.map(code => "language:" + code);
}

function readLanguages(clause, add) {
  const translating = /\b(?:translate|translation|translator)\b/.test(clause);
  const markers = translating
    ? /\b(?:translate|from|into|to|in|languages?\s*:)\s+/g
    : /\b(?:in|languages?\s*:|(?:support|supports|handles?|needs?|requires?|prefer)(?:\s+for)?)\s+/g;
  for (const marker of clause.matchAll(markers)) {
    const start = marker.index + marker[0].length;
    for (const feature of languageList(clause.slice(start))) add(feature, mode(clause, start, start));
  }
  const initial = languageNamePrefix(clause.replace(/^(?:an?|the)\s+/, ""));
  if (initial && /^\s+(?:chatbot|assistant|customer support|conversation)\b/.test(initial.rest)) {
    add("language:" + initial.code, "hard");
  }
  const input = /\b(?:read|summari[sz]e|classify|respond to|understand|handle)\s+(?:(?:an?|the|this|my)\s+)?/g;
  for (const marker of clause.matchAll(input)) {
    const start = marker.index + marker[0].length;
    const found = languageNamePrefix(clause.slice(start));
    if (found && /^\s+(?:text|emails?|documents?|messages?|reviews?|article|transcript|pdf)\b/.test(found.rest)) {
      add("language:" + found.code, mode(clause, start, start));
    }
  }
}

export function analyzeTask(options) {
  const hard = new Set();
  const soft = new Set();
  const tokenNeeds = { input: null, output: null, context: null };
  let budget = null;
  let budgetInclusive = true;
  let specialty = null;
  const clauses = fragments(options.task ?? "");
  const codeVideo = clauses.some(clause => animationTarget.test(clause)) &&
    clauses.flatMap(clause => clause.split(/,\s*|\b(?:instead|(?:i|we) (?:want|need) to)\s+/)).some(clause => {
      const match = animationCode.exec(clause);
      return match && !negative.test(match[0]) && mode(clause, match.index, match.index + match[0].length) !== "ignore";
    });
  const add = (feature, requirement) => {
    if (requirement === "hard") hard.add(feature);
    if (requirement === "soft") soft.add(feature);
  };

  for (const clause of clauses) {
    for (const [feature, pattern] of Object.entries(featureTerms)) {
      if (feature === "json" && /\bjson schema\b/.test(clause)) continue;
      for (const match of clause.matchAll(pattern)) {
        const requiresFeature = codeVideo && renderMedia.has(feature)
          ? needsMediaInput(clause, match.index, match[0])
          : meaningful(feature, clause, match.index, match[0]);
        if (!requiresFeature) continue;
        add(feature, mode(clause, match.index, match.index + match[0].length));
      }
    }
    for (const [label, pattern] of specialtyRules) {
      if (codeVideo && label === "video generation") continue;
      const match = clause.match(pattern);
      if (match && mode(clause, match.index, match.index + match[0].length) === "hard") specialty ??= label;
    }
    for (const [dimension, pattern] of Object.entries(tokenPatterns)) {
      for (const match of clause.matchAll(pattern)) {
        const count = tokenCount(match[1] ?? match[2]);
        const before = clause.slice(0, match.index);
        const isCeiling = /\b(?:at most|no more than|less than|under|maximum)\s*$/.test(before);
        if (count && !isCeiling && mode(clause, match.index, match.index + match[0].length) === "hard") {
          tokenNeeds[dimension] = Math.max(count, tokenNeeds[dimension] ?? 0);
        }
      }
    }
    for (const match of clause.matchAll(budgetPattern)) {
      const prefix = clause.slice(0, match.index);
      if (!/\b(?:under|below|less than|within|at most|no more than|budget|cap|maximum|max|up to)\s*(?:(?:of|is|at)\s+)?[:=]?\s*$/.test(prefix) &&
          !match[0].includes("or less")) continue;
      if (optional.test(prefix)) continue;
      const dollars = Number(match[1] ?? match[2] ?? match[3]) / (match[3] ? 100 : 1);
      if (!Number.isFinite(dollars) || dollars > (budget ?? Infinity)) continue;
      const inclusive = !/\b(?:under|below|less than)\s*$/.test(prefix) || /\bno more than\s*$/.test(prefix);
      budgetInclusive = dollars === budget ? budgetInclusive && inclusive : inclusive;
      budget = dollars;
    }
    readLanguages(clause, add);
  }
  if (options.freeOnly || budget === 0) hard.add("free");
  if (hard.has("schema")) hard.delete("json");
  for (const feature of hard) soft.delete(feature);
  if (hard.has("schema")) soft.delete("json");
  const inputTokens = Math.max(options.inputTokens, tokenNeeds.input ?? 0);
  const outputTokens = Math.max(options.outputTokens, tokenNeeds.output ?? 0);
  return {
    hard: [...hard], soft: [...soft], inputTokens, outputTokens, budget, budgetInclusive, specialty, codeVideo,
    includesMedia: [...hard].some(feature => mediaRequirements.has(feature)),
    context: Math.max(inputTokens + outputTokens, tokenNeeds.context ?? 0),
    askForOutputLimit: options.requireOutputLimit || tokenNeeds.output !== null,
    tokenNeeds
  };
}

export function requirementLabel(feature) {
  if (feature.startsWith("language:")) {
    return feature.slice(9).split("|").map(languageLabel).join(" or ") + " (model card)";
  }
  return features[feature] ?? feature;
}
