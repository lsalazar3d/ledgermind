// Optional free-tier LLM "voice". It only rephrases the deterministic plan; it never invents numbers.
// Off by default. Set GROQ_API_KEY (Groq free tier) or GEMINI_API_KEY (Google AI Studio free tier).
export function llmProvider(env = process.env) {
  if (env.GROQ_API_KEY) return { name: "groq", model: env.GROQ_MODEL || "llama-3.1-8b-instant" };
  if (env.GEMINI_API_KEY) return { name: "gemini", model: env.GEMINI_MODEL || "gemini-2.0-flash" };
  return null;
}
export async function polish(draft, { lang, memoryContext }, env = process.env, fetchImpl = globalThis.fetch) {
  const p = llmProvider(env); if (!p) return null;
  const sys = "You are LedgerMind, a careful bilingual family finance assistant. Rewrite the DRAFT answer to be warm and concise in " + (lang === "es" ? "Spanish" : "English") + ". Keep every number exactly as written. Do not add advice, numbers or facts that are not in the DRAFT or MEMORY. Educational only, not financial advice.";
  const user = "MEMORY:\n" + memoryContext + "\n\nDRAFT:\n" + draft;
  try {
    if (p.name === "groq") {
      const r = await fetchImpl("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.GROQ_API_KEY }, body: JSON.stringify({ model: p.model, temperature: 0.2, messages: [{ role: "system", content: sys }, { role: "user", content: user }] }) });
      const j = await r.json(); return { text: j.choices?.[0]?.message?.content, usage: { input_tokens: j.usage?.prompt_tokens, output_tokens: j.usage?.completion_tokens, total_tokens: j.usage?.total_tokens }, model: p.model };
    }
    const r = await fetchImpl("https://generativelanguage.googleapis.com/v1beta/models/" + p.model + ":generateContent?key=" + env.GEMINI_API_KEY, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: "user", parts: [{ text: user }] }] }) });
    const j = await r.json(); const u = j.usageMetadata || {};
    return { text: j.candidates?.[0]?.content?.parts?.map(x => x.text).join(""), usage: { input_tokens: u.promptTokenCount, output_tokens: u.candidatesTokenCount, total_tokens: u.totalTokenCount }, model: p.model };
  } catch (e) { return { text: null, error: String(e) }; }
}
