// HTTP API + static UI, shared by the local server (src/server.js) and the Vercel function (api/index.js).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalMeko } from "./stores/local-meko.js";
import { MekoMcp } from "./stores/meko-mcp.js";
import { LedgerMind, renderPlan } from "./ledgermind.js";
import { extractFacts } from "./extract.js";
import { SCENARIO, WHATIF_EXAMPLE } from "../seed/scenario.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KB_DIR = path.join(ROOT, "seed", "knowledge");

export function createContext(env = process.env) {
  if (env.MEKO_API_KEY) return new MekoMcp({ apiKey: env.MEKO_API_KEY, datapackId: env.MEKO_DATAPACK_ID, url: env.MEKO_MCP_URL || undefined });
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
  const ensure = async () => { if (!seeded) seeded = ctx instanceof LocalMeko ? seedKnowledge(ctx) : Promise.resolve(); await seeded; };

  async function state() {
    const tiers = await lm.mem.byTier();
    const strip = (arr) => arr.map(m => ({ id: m.id, text: m.text, meta: m.meta, updated_at: m.updated_at }));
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
    "POST /api/demo/reset": async () => { if (!(ctx instanceof LocalMeko)) throw new Error("reset is only available in the local sandbox"); ctx.reset(); seeded = null; lm = new LedgerMind(ctx, { env }); await ensure(); return { ok: true }; },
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
