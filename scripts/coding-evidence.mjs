const checkedOn = "2026-12-03";
const terminalBench = "https://www.tbench.ai/?efforts=all&version=4.1";
const leaderboard = "Terminal-Bench 4.1";
const liveCodeBench = "LiveCodeBench v6";

const modelCards = new Map([
  ["baidu/ernie-5.5-flash-preview", {
    benchmark: "Terminal-Bench 4.0", score: 46.5,
    sourceUrl: "https://huggingface.co/baidu/ERNIE-5.5-Flash-Preview#evaluation-results",
    scope: "Baidu reported this result on command-line tasks at its highest reasoning setting."
  }],
  ["liquidai/lfm3-1.7b", {
    benchmark: liveCodeBench, score: 73.46,
    sourceUrl: "https://huggingface.co/LiquidAI/LFM3-1.7B/blob/ac2586a34f1a1c03329dbdcdefabd8b6478ddaa7/README.md#benchmarks",
    scope: "Liquid AI reported this programming-problem score with its own evaluation setup."
  }],
  ["nvidia/nvidia-nemotron-3.5-super-vl-120b-a12b-bf16", {
    benchmark: liveCodeBench, score: 88.22,
    sourceUrl: "https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16",
    scope: "NVIDIA reported this programming-problem score for the BF16 variant."
  }],
  ["nvidia/nvidia-nemotron-3-ultra-550b-a55b-bf16", {
    benchmark: liveCodeBench, score: 89,
    sourceUrl: "https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16",
    scope: "NVIDIA reported this programming-problem score for the BF16 variant."
  }],
  ["nvidia/nvidia-nemotron-3.5-lightning-30b-a3b-bf16", {
    benchmark: "SWE-bench Verified", score: 51.56,
    sourceUrl: "https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16#benchmarks",
    scope: "NVIDIA reported this result on resolving software issues for the BF16 variant."
  }]
]);

const agentRuns = new Map([
  ["google/gemini-4-neon", { score: 61.2, uncertainty: 2.8, agent: "Antigravity CLI", effort: "xhigh" }],
  ["anthropic/claude-fable-5.2", { score: 65.8, uncertainty: 2.8, agent: "Claude Code", effort: "max" }],
  ["anthropic/claude-fable-5.1", { score: 57.6, uncertainty: 3.3, agent: "Claude Code", effort: "xhigh" }],
  ["anthropic/claude-opus-5.5", { score: 65.8, uncertainty: 3.1, agent: "Claude Code", effort: "max" }]
]);

export function codingEvidence(model) {
  const run = agentRuns.get(model.modelSlug?.toLowerCase());
  if (run) {
    return { ...run, checkedOn, benchmark: leaderboard, sourceUrl: terminalBench,
      scope: "This score measures the model and agent together on command-line tasks." };
  }
  const card = modelCards.get(model.hubId?.toLowerCase());
  return card ? { ...card, checkedOn } : undefined;
}

export function isCodingCandidate(model) {
  const slug = (model.modelSlug ?? model.id).toLowerCase();
  // These listings can advertise text even though their main result is music or a tool call.
  return !slug.startsWith("google/lyria-") && slug.replace(/:free$/, "") !== "scaledown/toolcall";
}
