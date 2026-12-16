// Runs the synthetic 3-session scenario against the active backend and prints what changed.
// With no env vars it uses the offline sandbox (data/ledgermind.json). With MEKO_API_KEY + MEKO_DATAPACK_ID it writes to Meko Cloud.
import fs from "node:fs";
import { createApp, sharedMemoryView, compareShared } from "../src/app.js";
import { SCENARIO } from "../seed/scenario.js";
const app = createApp();
if (process.argv.includes("--reset") && app.ctx.reset) app.ctx.reset();
const traces = await app.runScenario();
const rows = traces.map(t => ({ session: t.sessionId, date: t.date, lang: t.lang, intent: t.intent, memory_writes: t.steps.find(s => s.step === "memory_write")?.ops.length || 0, rule: t.steps.find(s => s.step === "agents")?.allocation?.rule || "", memory_context_tokens_est: t.tokens.memoryContext, full_history_tokens_est: t.tokens.fullHistoryBaseline, ms: t.ms }));
console.table(rows);
fs.mkdirSync("docs", { recursive: true });
// Shared-memory story: who learned what, who reused it, and with vs without shared memory.
const sharedView = await sharedMemoryView(app.lm);
const sharedCompare = await compareShared(app.lm, SCENARIO[SCENARIO.length - 1].date);
console.log("\n=== Shared-memory view (memory -> agent that learned it -> agents that reused it) ===");
for (const [agent, list] of Object.entries(sharedView.by_agent)) for (const m of list) console.log(agent.padEnd(22) + " | " + (m.learned_in || "").padEnd(24) + " | " + m.text.slice(0, 70) + (m.reused_by.length ? "  -> reused by " + m.reused_by.join(", ") : ""));
console.log("\n=== Decision traces: cross-agent reuse ===");
for (const t of traces.filter(t => t.reuse)) { const st = t.steps.find(x => x.step === "shared_memory"); console.log(t.sessionId + " " + t.date + ": " + st.reused_from_other_agents + " of " + st.evidence_memories + " evidence memories were learned by a different agent. Handoffs: " + st.handoffs.join("; ")); }
console.log("\n=== With vs without shared memory (as of " + sharedCompare.asOf + ") ===");
console.log("WITH shared memory (" + sharedCompare.withSharedMemory.recommendations.length + " recommendations):");
for (const r of sharedCompare.withSharedMemory.recommendations) console.log("  - [" + r.agent + "] " + r.text.slice(0, 150));
console.log("WITHOUT shared memory, each specialist sees only what it learned itself (" + sharedCompare.withoutSharedMemory.recommendations.length + " recommendations):");
for (const r of sharedCompare.withoutSharedMemory.recommendations) console.log("  - [" + r.agent + "] " + r.text.slice(0, 150));
console.log("Silos:", JSON.stringify(sharedCompare.withoutSharedMemory.silos));
const realMeko = app.ctx.calls ? app.ctx.calls.reduce((a, c) => { a[c.tool] = (a[c.tool] || 0) + 1; return a; }, {}) : null;
if (realMeko) console.log("\nMeko tool calls this run:", JSON.stringify(realMeko));
fs.writeFileSync("docs/demo-run.json", JSON.stringify({ backend: app.ctx.name, meko_url: app.ctx.url || null, datapack_id: app.ctx.datapackId || null, generated: new Date().toISOString(), note: "token counts are estimates at ~4 characters per token", rows, replies: traces.map(t => ({ session: t.sessionId, input: t.input, reply: t.reply })), sharedMemoryView: sharedView, sharedMemoryComparison: sharedCompare, reuseByTurn: traces.filter(t => t.reuse).map(t => ({ session: t.sessionId, date: t.date, summary: t.steps.find(x => x.step === "shared_memory"), byRecommendation: t.reuse })), mekoToolCalls: realMeko }, null, 2));
console.log("wrote docs/demo-run.json (backend: " + app.ctx.name + ")");
