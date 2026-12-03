export const evidenceTopics = Object.freeze({
  finance: Object.freeze({
    source: "Finance LLM Bench",
    link: "https://github.com/nsozturk/finance-llm-bench#results",
    method: "https://aclanthology.org/2021.emnlp-main.300/",
    scope: "FinQA tests calculations on company reports and gives related evidence for budgeting."
  }),
  coding: Object.freeze({
    source: "Google’s Gemma 4 model card",
    link: "https://huggingface.co/google/gemma-4-31B#benchmark-results",
    method: "https://livecodebench.github.io/",
    scope: "LiveCodeBench v6 measures success on programming problems. Google reported these scores."
  }),
  "code-video": Object.freeze({
    source: "OpenRouter benchmark data",
    link: "https://openrouter.ai/api/v1/models?output_modalities=all",
    scope: "OpenRouter reports these Design Arena scores for videos made with code."
  }),
  creative: Object.freeze({
    source: "EQ-Bench leaderboard",
    link: "https://eqbench.com/creative_writing",
    method: "https://github.com/EQ-bench/creative-writing-bench",
    scope: "EQ-Bench compares general creative writing. Its prompts do not test songwriting or rap lyrics."
  })
});

export const supportedEvidenceTopics = new Set(["finance", "coding", "creative", "translation", "summarization", "documents", "vision", "audio", "video", "tools", "structured", "math", "general"]);

export function taskEvidenceTopic(task, needs) {
  if (needs.codeVideo) return "code-video";
  const text = task.normalize("NFKC").toLowerCase();
  const withoutApiBudget = text.replace(/\bbudget\s+(?:(?:of|under|up to)\s+)?(?:\$\s*)?\d+(?:\.\d+)?\s*(?:usd|cents?)?\s*(?:\/|per\s+)(?:api\s+)?(?:request|call|run)s?\b/g, "");
  if (/\b(?:budgeting|(?:monthly|annual|personal|household|project|operating|department) budgets?|cash[ -]flow|expense track(?:er|ing)|spending plans?|income and expenses|financial (?:analysis|statements?|reports?|tables?|forecasts?)|(?:build|create|make|plan|prepare) (?:me )?(?:a |my |the )?budget)\b/.test(withoutApiBudget)) return "finance";
  if (/\b(?:coding|programming|debug(?:ging)?|code review|unit tests?|(?:write|generate|fix) (?:some |the |a )?(?:python |javascript |typescript )?code|leetcode)\b/.test(text)) return "coding";
  if (/\b(?:translat\w+|localiz\w+)\b/.test(text)) return "translation";
  if (/\b(?:songwrit\w*|rap|lyrics|creative writing|poem|poetry|(?:write|draft) (?:me )?(?:a |an )?(?:short story|scene|song|verse|fiction))\b/.test(text)) return "creative";
  if (needs.hard.some(feature => ["pdf", "docx", "xlsx", "file"].includes(feature)) || /\b(?:ocr|document extraction)\b/.test(text)) return "documents";
  if (needs.hard.includes("video")) return "video";
  if (needs.hard.includes("audio")) return "audio";
  if (needs.hard.includes("image")) return "vision";
  if (needs.hard.includes("tools")) return "tools";
  if (needs.hard.some(feature => feature === "schema" || feature === "json")) return "structured";
  if (/\b(?:summari[sz]\w*|summar(?:y|ies))\b/.test(text)) return "summarization";
  if (/\b(?:math(?:ematics)?|algebra|geometry|arithmetic|proof|calculus)\b/.test(text)) return "math";
  return "general";
}

export function taskEvidenceKey(model, topic) {
  if (topic === "finance") return model.source === "openrouter" ? model.id : null;
  if ((topic === "coding" || topic === "creative") && model.source !== "custom") return model.modelSlug?.toLowerCase() ?? null;
  return null;
}

export function comparisonEvidence(topic, records = []) {
  const entries = new Map(records.map(record => [record.key, record]));
  const recordFor = topic === "code-video"
    ? model => Number.isFinite(model.codeVideoElo)
      ? { benchmark: "Design Arena Code to Video", score: model.codeVideoElo, metric: "Elo" } : undefined
    : model => entries.get(taskEvidenceKey(model, topic));
  return {
    recordFor,
    evidenceRank(model) {
      const record = recordFor(model);
      if (!record) return -1;
      return record.metric === "Elo" ? record.score : 0;
    }
  };
}
