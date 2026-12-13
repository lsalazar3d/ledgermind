// LocalMeko: an offline, zero-key sandbox that implements the same MCP tool names and
// argument shapes LedgerMind uses on Meko Cloud (memory_*, conversation_*, knowledgebase_*,
// context_search, artifact_*, track_token_usage). It lets judges run the full demo with no
// account. It is NOT Meko; set MEKO_API_KEY to use the real Meko context layer.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { embed, hybridScore } from "../textutil.js";

const now = () => new Date().toISOString();
const uid = (p) => p + "_" + crypto.randomUUID().slice(0, 12);

export class LocalMeko {
  constructor({ file = null } = {}) {
    this.name = "local-sandbox";
    this.file = file;
    this.data = { datapack: { datapack_id: "local-datapack", name: "ledgermind-local" }, conversations: [], memories: [], kb: [], artifacts: {}, tokenUsage: [], searchLog: [] };
    if (file && fs.existsSync(file)) {
      try { this.data = { ...this.data, ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { /* start fresh */ }
    }
    this._vec = new Map();
  }
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data));
  }
  reset() { const dp = this.data.datapack; this.data = { datapack: dp, conversations: [], memories: [], kb: [], artifacts: {}, tokenUsage: [], searchLog: [] }; this._vec.clear(); this.save(); }
  vec(id, text) { const k = id + "|" + text.length; if (!this._vec.has(k)) this._vec.set(k, embed(text)); return this._vec.get(k); }

  rank(query, items, getText, limit) {
    const q = embed(query);
    return items.map(it => ({ it, ...hybridScore(query, getText(it), q, this.vec(it.id, getText(it))) }))
      .filter(r => r.score > 0.05).sort((a, b) => b.score - a.score).slice(0, limit);
  }
  band(top) { return top >= 0.45 ? "high" : top >= 0.25 ? "mid" : "low"; }
  logSearch(tool, query, results) {
    const top = results[0]?.score || 0;
    this.data.searchLog.push({ log_id: uid("log"), tool, query, top_score: top, band: this.band(top), at: now() });
  }

  async callTool(name, a = {}) {
    const d = this.data;
    switch (name) {
      case "datapack_describe": return { ...d.datapack, backend: "local-sandbox" };
      case "conversation_create": {
        let c = d.conversations.find(x => x.session_id === a.session_id);
        if (!c) { c = { conversation_id: uid("conv"), session_id: a.session_id, title: a.title || a.session_id, agent_id: a.agent_id, metadata: a.metadata || {}, created_at: now(), messages: [] }; d.conversations.push(c); this.save(); }
        return { conversation_id: c.conversation_id, session_id: c.session_id };
      }
      case "conversation_add_message": {
        const c = d.conversations.find(x => x.conversation_id === a.conversation_id);
        if (!c) throw new Error("conversation not found");
        const id = a.seed ? "msg_" + crypto.createHash("sha256").update(a.seed).digest("hex").slice(0, 12) : uid("msg");
        if (!c.messages.find(m => m.message_id === id)) c.messages.push({ message_id: id, input: a.input, output: a.output, reasoning: a.reasoning, plan: a.plan || [], agent_id: a.agent_id, metadata: a.metadata || {}, created_at: now() });
        this.save();
        return { message_id: id };
      }
      case "conversation_list": return { conversations: d.conversations.map(({ messages, ...c }) => ({ ...c, message_count: messages.length })) };
      case "conversation_get": {
        const c = d.conversations.find(x => x.conversation_id === a.conversation_id);
        return c ? { ...c, messages: a.include_messages ? c.messages : undefined } : { error: "not found" };
      }
      case "memory_add": {
        const m = { id: uid("mem"), memory: a.text, metadata: a.metadata || {}, agent_id: a.agent_id || "meko_agent", run_id: a.run_id || null, conversation_id: a.conversation_id || null, created_at: now(), updated_at: now() };
        d.memories.push(m); this.save();
        return { results: [{ id: m.id, memory: m.memory, event: "ADD" }] };
      }
      case "memory_update": {
        const m = d.memories.find(x => x.id === a.memory_id); if (!m) return { error: "memory not found" };
        m.memory = a.text; m.updated_at = now(); if (a.metadata) m.metadata = a.metadata; this.save();
        return { id: m.id, memory: m.memory, event: "UPDATE" };
      }
      case "memory_delete_by_id": {
        const i = d.memories.findIndex(x => x.id === a.memory_id); if (i < 0) return { error: "memory not found" };
        d.memories.splice(i, 1); this.save(); return { deleted: true, id: a.memory_id };
      }
      case "memory_get_by_id": return d.memories.find(x => x.id === a.memory_id) || { error: "memory not found" };
      case "memory_get_all": {
        const size = Math.min(a.page_size || 20, 100), page = a.page || 1;
        const sorted = [...d.memories].sort((x, y) => y.created_at.localeCompare(x.created_at));
        return { results: sorted.slice((page - 1) * size, page * size), total: sorted.length, total_pages: Math.max(1, Math.ceil(sorted.length / size)), page };
      }
      case "memory_search": {
        const r = this.rank(a.query, d.memories, m => m.memory, a.limit || 10);
        const results = r.map(x => ({ id: x.it.id, memory: x.it.memory, metadata: x.it.metadata, score: x.score, raw_similarity_score: x.raw_similarity_score }));
        this.logSearch("memory_search", a.query, results); return { results };
      }
      case "knowledgebase_add_text": { // sandbox convenience for seeding; on Meko Cloud use knowledgebase_upload_document
        const doc = { document_id: uid("doc"), filename: a.filename, chunks: chunk(a.text).map((t, i) => ({ id: a.filename + "#" + i, text: t })) };
        d.kb = d.kb.filter(x => x.filename !== a.filename); d.kb.push(doc); this.save(); return { document_id: doc.document_id, chunks: doc.chunks.length };
      }
      case "knowledgebase_search": {
        const all = d.kb.flatMap(doc => doc.chunks.map(c => ({ ...c, document_id: doc.document_id, filename: doc.filename })));
        const results = this.rank(a.query, all, c => c.text, a.limit || 5).map(x => ({ document_id: x.it.document_id, chunk_id: x.it.id, filename: x.it.filename, content: x.it.text, score: x.score }));
        this.logSearch("knowledgebase_search", a.query, results); return { results };
      }
      case "context_search": {
        const lim = a.limit || 5, src = a.force_source || "auto";
        const mem = src === "auto" || src === "memory" ? (await this.callTool("memory_search", { query: a.query, limit: lim })).results : [];
        const kb = src === "auto" || src === "knowledge_base" ? (await this.callTool("knowledgebase_search", { query: a.query, limit: lim })).results : [];
        const turns = d.conversations.flatMap(c => c.messages.map(m => ({ id: m.message_id, conversation_id: c.conversation_id, session_id: c.session_id, text: "User: " + m.input + "\nAgent: " + m.output })));
        const conv = src === "auto" || src === "conversation" ? this.rank(a.query, turns, t => t.text, lim).map(x => ({ ...x.it, score: x.score })) : [];
        const top = Math.max(mem[0]?.score || 0, kb[0]?.score || 0, conv[0]?.score || 0);
        return { memory: { status: "ok", results: mem }, knowledge_base: { status: "ok", results: kb }, conversation: { status: "ok", results: conv }, match_quality: this.band(top), agent_hint: top < 0.25 ? "Weak match: ask the user or add context." : "Use the strongest bucket first." };
      }
      case "artifact_put": {
        const hash = crypto.createHash("sha256").update(Buffer.from(a.content_base64, "base64")).digest("hex");
        d.artifacts[hash] = { filename: a.filename, content_type: a.content_type, content_base64: a.content_base64, agent_id: a.agent_id, created_at: now() };
        this.save(); return { content_hash: hash, filename: a.filename };
      }
      case "artifact_get": return d.artifacts[a.content_hash] || { error: "artifact not found" };
      case "track_token_usage": { d.tokenUsage.push({ ...a, at: now() }); this.save(); return { ok: true }; }
      case "selflearning_status": {
        const recent = d.searchLog.slice(-200); const low = recent.filter(x => x.band === "low");
        return { searches: recent.length, low_matches: low.length, todos: low.length ? [{ todo_id: "add_context", kind: "add_context", examples: [...new Set(low.map(x => x.query))].slice(0, 5) }] : [] };
      }
      default: throw new Error("LocalMeko: tool not implemented: " + name);
    }
  }
}

export function chunk(text, max = 900) {
  // One chunk per markdown section (heading + body); long sections are split on blank lines.
  const sections = String(text).split(/\n(?=#{1,3} )/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const s of sections) {
    if (s.length <= max) { out.push(s); continue; }
    let cur = ""; for (const p of s.split(/\n\n/)) { if ((cur + "\n\n" + p).length > max && cur) { out.push(cur); cur = p; } else cur = cur ? cur + "\n\n" + p : p; }
    if (cur) out.push(cur);
  }
  return out;
}
