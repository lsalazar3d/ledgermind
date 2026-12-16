// Proves LedgerMind runs against a REAL Meko server (local open-source Meko by default), not the mock.
// Usage: MEKO_LOCAL=1 node scripts/verify-real-meko.js
// Uses its own datapack (default "ledgermind-verify-<time>") so demo data is untouched. Exits non-zero on any failed check.
import { mekoConfigFromEnv } from "../src/app.js";
import { MekoMcp } from "../src/stores/meko-mcp.js";
import { LedgerMind } from "../src/ledgermind.js";
import { seedKnowledge, compareShared, sharedMemoryView } from "../src/app.js";
import { SCENARIO } from "../seed/scenario.js";

const cfg = mekoConfigFromEnv({ MEKO_LOCAL: "1", ...process.env });
if (!cfg) { console.error("No Meko configured."); process.exit(2); }
const dpName = process.env.MEKO_VERIFY_DATAPACK || "ledgermind-verify-" + Date.now();
const ctx = new MekoMcp({ ...cfg, datapackId: null });
const checks = [];
const check = (name, ok, detail = "") => { checks.push({ name, ok: !!ok, detail }); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  (" + detail + ")" : "")); };

const tools = await ctx.listTools();
check("connected to a real Meko MCP server", (tools.tools || []).some(t => t.name === "memory_add"), ctx.name + " " + ctx.url);
const dp = await ctx.ensureDatapack(dpName);
check("datapack ready", !!dp, dpName + " " + dp);
const kb = await seedKnowledge(ctx);
check("knowledge base uploaded", Array.isArray(kb) && kb.length >= 2, kb.length + " files");
await new Promise(r => setTimeout(r, 3000)); // indexing

const lm = new LedgerMind(ctx, { env: {} });
const traces = [];
for (const s of SCENARIO) {
  for (const text of s.turns) traces.push(await lm.turn({ sessionId: s.session, text, date: s.date, title: s.title }));
  for (const fb of s.feedback) await lm.feedback({ ...fb, sessionId: s.session, date: s.date });
}
check("3-session scenario ran", traces.length === 6, traces.length + " turns");
check("session 1 plan uses remembered income", /surplus \$1,345/.test(traces[1].reply));
check("session 2 rent change remembered (conflict resolved)", /1,800/.test(traces[2].reply) && /1,650/.test(traces[2].reply));
check("session 3 adapts to the baby (resilience mode)", /resilience/.test(traces[5].steps.find(s => s.step === "agents")?.allocation?.rule || ""));

// Read back from Meko itself (a fresh client, no in-process state).
const fresh = new MekoMcp({ ...cfg, datapackId: dp });
const listed = await fresh.listAllMemories();
const mems = listed.memories || [];
check("memories persisted in Meko", mems.length >= 20, mems.length + " memories via " + listed.source);
const tagged = mems.filter(m => /"learned_by":"ledgermind-/.test(String(m.memory ?? m.data ?? "")));
check("every memory records which agent learned it", tagged.length === mems.length, tagged.length + "/" + mems.length);
const agents = new Set(mems.map(m => m.agent_id));
check("several specialist agents wrote to the shared memory", ["ledgermind-budget", "ledgermind-debt", "ledgermind-savings", "ledgermind-goals"].every(a => agents.has(a)), [...agents].join(", "));

const boot = await fresh.conversationFor("ledgermind-coordinator");
const cl = await fresh.callTool("conversation_list", { conversation_id: boot, limit: 50 });
let traced = 0, withReuse = 0;
for (const c of cl.conversations || []) {
  const g = await fresh.callTool("conversation_get", { conversation_id: c.id, include_messages: true, agent_id: c.agent_id });
  for (const msg of g.messages || []) { if (msg.reasoning) traced++; if (/Shared memory:/.test(msg.reasoning || "")) withReuse++; }
}
check("decision traces stored in Meko with reasoning", traced >= 6, traced + " traced turns");
check("plan traces name cross-agent reuse", withReuse >= 3, withReuse + " plan traces");

const recall = traces[5].steps.find(s => s.step === "recall");
check("context_search returns Meko memory hits", (recall?.buckets?.memory?.hits || []).length > 0, (recall?.buckets?.memory?.hits || []).length + " hits");
const kbCited = (traces[5].recs || []).some(r => (r.evidence?.knowledge || []).length > 0);
check("recommendations cite knowledge-base chunks", kbCited);
check("plan artifacts stored", traces.filter(t => t.steps.find(s => s.step === "persist")?.artifact).length >= 3);

const cmp = await compareShared(lm, SCENARIO[2].date);
check("with shared memory: full plan", cmp.withSharedMemory.recommendations.length >= 4, cmp.withSharedMemory.recommendations.length + " recommendations");
check("without shared memory: siloed specialists lose most of the plan", cmp.withoutSharedMemory.recommendations.length < cmp.withSharedMemory.recommendations.length, cmp.withoutSharedMemory.recommendations.length + " vs " + cmp.withSharedMemory.recommendations.length);
const view = await sharedMemoryView(lm);
check("shared-memory view groups memories by learning agent", Object.keys(view.by_agent).length >= 4, Object.keys(view.by_agent).join(", "));

const calls = ctx.calls.reduce((a, c) => { a[c.tool] = (a[c.tool] || 0) + 1; return a; }, {});
console.log("\nMeko tool calls:", JSON.stringify(calls));
const failed = checks.filter(c => !c.ok).length;
console.log((checks.length - failed) + "/" + checks.length + " checks passed against " + ctx.name + " (" + dpName + ")");
process.exit(failed ? 1 : 0);
