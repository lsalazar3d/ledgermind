// MemoryManager: LedgerMind's 3-tier memory on top of the Meko context layer.
//  - Episodic  : saved conversation turns (conversation_add_message) + decision summaries (memory_add)
//  - Semantic  : typed household facts (income, bills, debts, goals, savings, life events), one per key,
//                updated in place with memory_update and a provenance trail (conflict resolution)
//  - Procedural/Temporal : guardrails, preferences, learnings from feedback, and dated deadlines
// Each memory's text is a readable sentence plus a compact JSON tag so the same records work on
// Meko Cloud (text-only memories) and on the offline sandbox.
import { normalizeMemories } from "./stores/meko-mcp.js";

const TAG_RE = /\s*⟦LM(\{.*\})⟧\s*$/s;
export function encodeMemory(text, meta) { return text.trim() + " ⟦LM" + JSON.stringify(meta) + "⟧"; }
export function decodeMemory(raw) {
  const m = String(raw || "").match(TAG_RE);
  if (!m) return { text: String(raw || ""), meta: null };
  try { return { text: raw.replace(TAG_RE, ""), meta: JSON.parse(m[1]) }; } catch { return { text: raw, meta: null }; }
}
const FIELDS = ["monthly", "amount", "balance", "apr", "min", "target", "saved", "deadline", "dueDay", "dueDate", "startDate", "when", "value", "rule", "label", "category", "variable"];
const sameValue = (a, b) => FIELDS.every(k => (a[k] ?? null) === (b[k] ?? null));

export class MemoryManager {
  constructor(ctx, { agentId = "ledgermind-memory" } = {}) { this.ctx = ctx; this.agentId = agentId; this.cache = null; }

  async all() {
    if (this.cache) return this.cache;
    const out = []; let page = 1, pages = 1;
    do {
      const r = await this.ctx.callTool("memory_get_all", { page, page_size: 100, agent_id: this.agentId });
      out.push(...normalizeMemories(r)); pages = r.total_pages || 1; page++;
    } while (page <= pages && page < 50);
    this.cache = out.map(m => { const d = decodeMemory(m.memory); return { ...m, text: d.text, meta: d.meta || { tier: "episodic", kind: "note" } }; });
    return this.cache;
  }
  invalidate() { this.cache = null; }
  async byTier() {
    const all = await this.all(); const t = { episodic: [], semantic: [], procedural: [], temporal: [] };
    for (const m of all) (t[m.meta.tier] || t.episodic).push(m); return t;
  }

  /** Upsert one extracted fact with conflict resolution. Returns the op performed, for the trace. */
  async upsertFact(fact, { conversationId, sessionLabel }) {
    const all = await this.all();
    const existing = all.find(m => m.meta.tier === fact.tier && m.meta.kind === fact.kind && m.meta.key === fact.key);
    const { text, tier, kind, key, session, ...rest } = fact;
    const meta = { tier, kind, key, ...Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== null && v !== undefined && k !== "date" || k === "date")), source: sessionLabel, observed: fact.date };
    if (existing) {
      if (sameValue(existing.meta, meta)) return { op: "confirm", id: existing.id, text: existing.text };
      const history = [...(existing.meta.history || []), { text: existing.text, source: existing.meta.source, observed: existing.meta.observed }].slice(-5);
      // keep progress fields that the new statement did not mention (e.g. saved toward a goal)
      const merged = { ...existing.meta, ...meta, history };
      for (const k of FIELDS) if (meta[k] === undefined && existing.meta[k] !== undefined) merged[k] = existing.meta[k];
      const newText = text + " (updated in " + sessionLabel + "; was: " + existing.text.replace(/\s*\(updated in.*$/, "") + ")";
      await this.ctx.callTool("memory_update", { memory_id: existing.id, text: encodeMemory(newText, merged), conversation_id: conversationId, agent_id: this.agentId });
      this.invalidate();
      return { op: "update", id: existing.id, text: newText, previous: existing.text };
    }
    const r = await this.ctx.callTool("memory_add", { text: encodeMemory(text, meta), conversation_id: conversationId, agent_id: this.agentId, metadata: { tier, kind, key }, run_id: conversationId });
    this.invalidate();
    const id = normalizeMemories(r)[0]?.id || r.id || null;
    return { op: "add", id, text };
  }

  async addEpisode(text, meta, conversationId) {
    const r = await this.ctx.callTool("memory_add", { text: encodeMemory(text, { tier: "episodic", kind: "decision", ...meta }), conversation_id: conversationId, agent_id: this.agentId, metadata: { tier: "episodic" } });
    this.invalidate(); return normalizeMemories(r)[0]?.id || null;
  }
  async addLearning(key, text, meta, conversationId) {
    return this.upsertFact({ tier: "procedural", kind: "learning", key, text, ...meta, date: meta.date }, { conversationId, sessionLabel: meta.source || "feedback" });
  }
  async edit(id, newText) {
    const m = (await this.all()).find(x => x.id === id); if (!m) throw new Error("memory not found");
    await this.ctx.callTool("memory_update", { memory_id: id, text: encodeMemory(newText, { ...m.meta, edited_by_user: true }), agent_id: this.agentId });
    this.invalidate();
  }
  async forget(id) { await this.ctx.callTool("memory_delete_by_id", { memory_id: id, agent_id: this.agentId }); this.invalidate(); }

  async search(query, limit = 8) {
    const r = await this.ctx.callTool("memory_search", { query, limit, agent_id: this.agentId });
    return normalizeMemories(r).map(m => { const d = decodeMemory(m.memory); return { ...m, text: d.text, meta: d.meta || {} }; });
  }
}
