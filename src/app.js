// HTTP API + static UI, shared by the local server (src/server.js) and the Vercel function (api/index.js).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { LocalMeko } from "./stores/local-meko.js";
import { MekoMcp } from "./stores/meko-mcp.js";
import { LedgerMind, renderPlan, annotateReuse } from "./ledgermind.js";
import { extractFacts } from "./extract.js";
import { SCENARIO, WHATIF_EXAMPLE } from "../seed/scenario.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KB_DIR = path.join(ROOT, "seed", "knowledge");

const LOCAL_MEKO_URL = "http://127.0.0.1:7777/mcp";
const isLocalUrl = (u) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(u || "");

/** Meko connection settings from env, or null for the offline sandbox.
 *  Cloud: MEKO_API_KEY. Local open-source Meko: MEKO_LOCAL=1 or a localhost MEKO_MCP_URL; the token comes
 *  from MEKO_API_KEY / MEKO_TOKEN, else from running `meko token` (MEKO_BIN if not on PATH). Never logged. */
export function mekoConfigFromEnv(env = process.env) {
  const url = env.MEKO_MCP_URL || (env.MEKO_LOCAL ? LOCAL_MEKO_URL : null);
  if (url && isLocalUrl(url)) {
    let token = env.MEKO_TOKEN || env.MEKO_API_KEY;
    if (!token) { try { token = execFileSync(env.MEKO_BIN || "meko", ["token"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { } }
    if (!token) throw new Error("Local Meko selected but no token: start Meko, put `meko` on PATH or set MEKO_BIN, or set MEKO_TOKEN.");
    return { apiKey: token, datapackId: env.MEKO_DATAPACK_ID || null, url };
  }
  if (env.MEKO_API_KEY) return { apiKey: env.MEKO_API_KEY, datapackId: env.MEKO_DATAPACK_ID || null, url: url || undefined };
  return null;
}

export function createContext(env = process.env) {
  const cfg = mekoConfigFromEnv(env);
  if (cfg) return new MekoMcp(cfg);
  const file = env.LEDGERMIND_DATA_FILE || (env.VERCEL ? "/tmp/ledgermind.json" : path.join(ROOT, "data", "ledgermind.json"));
  return new LocalMeko({ file });
}

export async function seedKnowledge(ctx) {
  if (ctx instanceof LocalMeko && ctx.data.kb.length) return { skipped: true };
  const out = [];
  for (const f of fs.readdirSync(KB_DIR).filter(f => f.endsWith(".md"))) out.push(await ctx.callTool("knowledgebase_add_text", { filename: f, text: fs.readFileSync(path.join(KB_DIR, f), "utf8") }));
  return out;
}

export function createApp({ env = process.env, ctx = createContext(env) } = {}) {
  let lm = new LedgerMind(ctx, { env }); let seeded = null;
  const ensure = async () => {
    if (!seeded) seeded = (async () => {
      if (ctx instanceof LocalMeko) return seedKnowledge(ctx);
      // Real Meko: pick the datapack by name when no id is given, and seed the knowledge base once.
      if (ctx.local && !ctx.datapackId) await ctx.ensureDatapack(env.MEKO_DATAPACK_NAME || "ledgermind-contextcon");
      if (ctx.local || env.MEKO_SEED_KB === "1") await seedKnowledge(ctx);
    })();
    await seeded;
  };

  async function state() {
    const tiers = await lm.mem.byTier();
    const strip = (arr) => arr.map(m => ({ id: m.id, text: m.text, meta: m.meta, learned_by: m.learned_by || null, updated_at: m.updated_at }));
    let conversations = []; try { const r = await ctx.callTool("conversation_list", { limit: 50 }); conversations = r.conversations || r.results || []; } catch { }
    let selflearning = null; try { selflearning = await ctx.callTool("selflearning_status", {}); } catch { }
    return { backend: ctx.name, tiers: { episodic: strip(tiers.episodic), semantic: strip(tiers.semantic), procedural: strip(tiers.procedural), temporal: strip(tiers.temporal) }, conversations, traces: lm.traces.slice(-20), selflearning, scenario: SCENARIO.map(s => ({ session: s.session, date: s.date, title: s.title, turns: s.turns })), whatifExample: WHATIF_EXAMPLE };
  }

  async function runScenario(upTo = SCENARIO.length) {
    await ensure(); const traces = [];
    for (const s of SCENARIO.slice(0, upTo)) {
      for (const text of s.turns) traces.push(await lm.turn({ sessionId: s.session, text, date: s.date, title: s.title }));
      for (const fb of s.feedback) await lm.feedback({ ...fb, sessionId: s.session, date: s.date });
    }
    return traces;
  }

  const routes = {
    "GET /api/health": async () => ({ ok: true, backend: ctx.name }),
    "GET /api/state": state,
    "POST /api/chat": async (b) => lm.turn({ sessionId: b.sessionId || "session-live", text: String(b.text || "").slice(0, 4000), date: b.date || new Date().toISOString().slice(0, 10), title: b.title }),
    "POST /api/compare": async (b) => {
      const date = b.date || new Date().toISOString().slice(0, 10); const text = String(b.text || "What should we do with our extra money each month?");
      const withMem = await lm.plan({ asOf: date, memoryEnabled: true });
      const without = await lm.plan({ asOf: date, memoryEnabled: false, extraFacts: extractFacts(text, { date }) });
      return { question: text, withMemory: { reply: renderPlan(withMem.result, b.lang || "en", []), recs: withMem.result.recs }, withoutMemory: { reply: renderPlan(without.result, b.lang || "en", []), recs: without.result.recs } };
    },
    // Shared-memory view: every memory with the agent that learned it, plus which agents reused it.
    "GET /api/shared-memory": async () => sharedMemoryView(lm),
    // With vs without shared memory, as of a date (default: last scenario session).
    "POST /api/compare-shared": async (b) => compareShared(lm, b.date || SCENARIO[SCENARIO.length - 1].date),
    "POST /api/whatif": async (b) => {
      const date = b.date || new Date().toISOString().slice(0, 10);
      const before = await lm.plan({ asOf: date });
      const after = await lm.plan({ asOf: date, overrides: (p) => { if (b.incomeDelta) p.incomes.push({ id: "whatif", key: "whatif", monthly: +b.incomeDelta, text: b.label || "what-if income" }); if (b.extraBill) p.bills.push({ id: "whatif-bill", key: "whatif-bill", label: b.extraBill.label || "New bill", monthly: +b.extraBill.amount, category: "other" }); return p; } });
      return { label: b.label, before: { allocation: before.result.allocation, totals: before.result.totals, recs: before.result.recs }, after: { allocation: after.result.allocation, totals: after.result.totals, recs: after.result.recs }, persisted: false };
    },
    "POST /api/feedback": async (b) => lm.feedback({ recId: b.recId, accepted: !!b.accepted, sessionId: b.sessionId || "session-live", date: b.date || new Date().toISOString().slice(0, 10), note: b.note }),
    "POST /api/memory/update": async (b) => { await lm.mem.edit(b.id, String(b.text)); return { ok: true }; },
    "POST /api/memory/forget": async (b) => { await lm.mem.forget(b.id); return { ok: true }; },
    "POST /api/search": async (b) => ctx.callTool("context_search", { query: String(b.query || ""), limit: 5 }),
    "POST /api/demo/run": async (b) => ({ traces: await runScenario(b.upTo || SCENARIO.length) }),
    "POST /api/demo/reset": async () => { if (ctx instanceof LocalMeko) ctx.reset(); else if (ctx.local && ctx.clearMemories) await ctx.clearMemories(); else throw new Error("reset is only available in the local sandbox or local Meko"); seeded = null; lm = new LedgerMind(ctx, { env }); await ensure(); return { ok: true }; },
  };

  async function handle(req, res) {
    try {
      const url = new URL(req.url, "http://x"); let p = url.pathname.replace(/\/$/, "") || "/";
      if (p.startsWith("/api/index")) p = "/api" + (url.searchParams.get("path") ? "/" + url.searchParams.get("path") : "");
      const key = req.method + " " + p;
      if (routes[key]) {
        await ensure();
        let body = {}; if (req.method === "POST") body = req.body && typeof req.body === "object" ? req.body : JSON.parse((await readBody(req)) || "{}");
        const out = await routes[key](body);
        return send(res, 200, JSON.stringify(out), "application/json");
      }
      if (p.startsWith("/api/")) return send(res, 404, JSON.stringify({ error: "not found" }), "application/json");
      const file = path.join(ROOT, "public", p === "/" ? "index.html" : path.normalize(p).replace(/^(\.\.[\/\\])+/, ""));
      if (file.startsWith(path.join(ROOT, "public")) && fs.existsSync(file) && fs.statSync(file).isFile()) return send(res, 200, fs.readFileSync(file), mime(file));
      return send(res, 404, "not found", "text/plain");
    } catch (e) { return send(res, 500, JSON.stringify({ error: String(e.message || e) }), "application/json"); }
  }
  return { handle, routes, get lm() { return lm; }, ctx, runScenario };
}

function readBody(req) { return new Promise((ok, bad) => { let s = ""; req.on("data", c => { s += c; if (s.length > 1e6) req.destroy(); }); req.on("end", () => ok(s)); req.on("error", bad); }); }
function send(res, code, body, type) { res.statusCode = code; res.setHeader("Content-Type", type); res.setHeader("Cache-Control", "no-store"); res.end(body); }
function mime(f) { return f.endsWith(".html") ? "text/html; charset=utf-8" : f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : f.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream"; }

export async function sharedMemoryView(lm) {
  const all = await lm.mem.all();
  const byAgent = {};
  for (const m of all) { const a = m.learned_by || "unknown"; (byAgent[a] ||= []).push({ id: m.id, tier: m.meta.tier, kind: m.meta.kind, text: m.text, learned_in: m.meta.source || null, updated_by: m.meta.updated_by || [] }); }
  const reuse = {};
  for (const t of lm.traces) for (const [rec, v] of Object.entries(t.reuse || {})) for (const e of v.evidence) if (e.learned_by && e.learned_by !== v.decided_by) { const k = e.id; (reuse[k] ||= new Set()).add(v.decided_by); }
  for (const list of Object.values(byAgent)) for (const m of list) m.reused_by = [...(reuse[m.id] || [])];
  return { backend: lm.ctx.name, total: all.length, by_agent: byAgent };
}

export async function compareShared(lm, date) {
  const withShared = await lm.plan({ asOf: date, shared: true });
  const siloed = await lm.plan({ asOf: date, shared: false });
  const reuse = annotateReuse(withShared.result.recs, await lm.mem.all());
  const pick = (r) => ({ allocation: r.allocation, totals: r.totals, recommendations: r.recs.map(x => ({ id: x.id, agent: x.agent, text: x.en })), reminders: r.reminders.map(x => x.en) });
  return { asOf: date, withSharedMemory: pick(withShared.result), withoutSharedMemory: { ...pick(siloed.result), silos: siloed.result.silos }, reuse: reuse.summary, reuseByRecommendation: reuse.byRec };
}
