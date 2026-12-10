import { benchmarkURL } from "./benchmark.js";

const capabilities = ["image input", "PDF input", "uploaded files", "DOCX input", "XLSX input", "audio input", "video input", "JSON output", "JSON schema", "tool calling", "free only"];
const list = { type: "array", items: { type: "string", enum: capabilities }, uniqueItems: true };

export async function planSearch(task, key, signal) {
  const name = "search_model_catalog";
  const response = await fetch(benchmarkURL, {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    credentials: "omit", redirect: "error", signal,
    body: JSON.stringify({
      model: "openrouter/free",
      messages: [
        { role: "system", content: "Interpret the user's task and use search_model_catalog once. Infer capabilities needed to complete the described workflow. Distinguish inputs from requested outputs. Omit unsupported or speculative requirements. Provide a short explanation of your interpretation." },
        { role: "user", content: task }
      ],
      tools: [{ type: "function", function: { name, description: "Search the site's model catalog with required and preferred capabilities.", parameters: {
        type: "object", properties: { required: list, preferred: list, explanation: { type: "string" } },
        required: ["required", "preferred", "explanation"], additionalProperties: false
      } } }],
      tool_choice: "required", max_tokens: 550
    })
  });
  if (!response.ok) throw new Error(response.status === 401 ? "Check your OpenRouter key." : "OpenRouter could not analyze the task. Try again or use Compare models.");
  const call = (await response.json()).choices?.[0]?.message?.tool_calls?.[0]?.function;
  if (call?.name !== name) throw new Error("The agent did not return a catalog search.");
  const args = JSON.parse(call.arguments);
  if (![args.required,args.preferred].every(items => Array.isArray(items) && items.every(item => capabilities.includes(item))) ||
      typeof args.explanation !== "string" || !args.explanation.trim()) throw new Error("The agent returned an incomplete interpretation.");
  return {
    extra: [...args.required.map(item => "Must support " + item), ...args.preferred.map(item => "Prefer " + item)].join("; "),
    explanation: args.explanation.trim().slice(0,600)
  };
}
