// Runs the synthetic 3-session scenario against the active backend and prints what changed.
// With no env vars it uses the offline sandbox (data/ledgermind.json). With MEKO_API_KEY + MEKO_DATAPACK_ID it writes to Meko Cloud.
import fs from "node:fs";
import { createApp } from "../src/app.js";
const app = createApp();
if (process.argv.includes("--reset") && app.ctx.reset) app.ctx.reset();
const traces = await app.runScenario();
const rows = traces.map(t => ({ session: t.sessionId, date: t.date, lang: t.lang, intent: t.intent, memory_writes: t.steps.find(s => s.step === "memory_write")?.ops.length || 0, rule: t.steps.find(s => s.step === "agents")?.allocation?.rule || "", memory_context_tokens_est: t.tokens.memoryContext, full_history_tokens_est: t.tokens.fullHistoryBaseline, ms: t.ms }));
console.table(rows);
fs.mkdirSync("docs", { recursive: true });
fs.writeFileSync("docs/demo-run.json", JSON.stringify({ backend: app.ctx.name, generated: new Date().toISOString(), note: "token counts are estimates at ~4 characters per token", rows, replies: traces.map(t => ({ session: t.sessionId, input: t.input, reply: t.reply })) }, null, 2));
console.log("wrote docs/demo-run.json (backend: " + app.ctx.name + ")");
