// MekoMcp: talks to a Meko MCP server over MCP Streamable HTTP (JSON-RPC 2.0).
// Works with Meko Cloud (https://mcp.mekodata.ai/mcp + mko_tkn_ API key) and with
// local open-source Meko (http://127.0.0.1:7777/mcp + the token from `meko token`).
// Same callTool(name, args) interface as LocalMeko, so the agents do not care which backend is active.
// Local Meko differs from the Cloud/sandbox contract in a few ways; this client adapts them:
//  - tool results arrive wrapped as {"result": "<json string>"} (sometimes nested), so they are unwrapped;
//  - metadata arguments must be JSON strings, so objects are stringified;
//  - most tools need a conversation_id, so one is created per agent on demand;
//  - memory_get_all omits metadata, but LedgerMind keeps its tag inside the memory text, so nothing is lost;
//  - knowledge files are uploaded by local path (knowledgebase_upload_file) instead of a presigned URL.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export class MekoMcp {
  constructor({ apiKey, datapackId, url = "https://mcp.mekodata.ai/mcp", userAgent = "ledgermind/0.1", fetchImpl = globalThis.fetch } = {}) {
    if (!apiKey) throw new Error("MEKO_API_KEY is required for the Meko backend");
    this.url = url; this.local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(url);
    this.name = this.local ? "meko-local" : "meko-cloud";
    this.apiKey = apiKey; this.datapackId = datapackId; this.ua = userAgent; this.fetch = fetchImpl;
    this.sessionId = null; this.nextId = 1; this.ready = null; this.tools = null; this.convs = {}; this.calls = [];
  }
  headers() {
    const h = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer " + this.apiKey, "User-Agent": this.ua };
    if (this.sessionId) h["Mcp-Session-Id"] = this.sessionId;
    return h;
  }
  async rpc(method, params, notification = false) {
    const body = { jsonrpc: "2.0", method, params }; if (!notification) body.id = this.nextId++;
    const res = await this.fetch(this.url, { method: "POST", headers: this.headers(), body: JSON.stringify(body) });
    const sid = res.headers.get && res.headers.get("mcp-session-id"); if (sid) this.sessionId = sid;
    if (notification) return null;
    const text = await res.text();
    if (!res.ok) throw new Error("Meko MCP HTTP " + res.status + ": " + text.slice(0, 300));
    const msg = parseRpcBody(text, body.id);
    if (msg.error) throw new Error("Meko MCP error: " + JSON.stringify(msg.error));
    return msg.result;
  }
  async init() {
    if (!this.ready) this.ready = (async () => {
      await this.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ledgermind", version: "0.1.0" } });
      await this.rpc("notifications/initialized", {}, true);
    })();
    return this.ready;
  }
  async listTools() { await this.init(); const r = await this.rpc("tools/list", {}); this.tools = new Map((r.tools || []).map(t => [t.name, t])); return r; }
  async toolSchema(name) { if (!this.tools) await this.listTools(); return this.tools.get(name)?.inputSchema || null; }

  /** A conversation id for this agent, created once (local Meko requires conversation_id on most tools). */
  async conversationFor(agent) {
    const key = agent || "ledgermind";
    if (!this.convs[key]) {
      const r = await this.rawCall("conversation_create", { agent_id: agent, session_id: "ledgermind-" + key + "-" + Date.now(), title: "LedgerMind · " + key });
      this.convs[key] = r.conversation_id || r.id;
    }
    return this.convs[key];
  }

  async rawCall(name, a) {
    const result = await this.rpc("tools/call", { name, arguments: a });
    const out = unwrapToolResult(result);
    this.calls.push({ tool: name, agent: a.agent_id || null, error: !!(result?.isError || (out && out.error)) });
    if (result && result.isError) throw new Error("Meko tool " + name + " failed: " + JSON.stringify(out).slice(0, 300));
    if (out && typeof out === "object" && out.error) throw new MekoToolError(name, out);
    return out;
  }

  async callTool(name, args = {}) {
    await this.init();
    const a = { ...args }; if (this.datapackId && !a.datapack_id && name !== "datapack_create") a.datapack_id = this.datapackId;
    if (name === "knowledgebase_add_text") return this.uploadText(a.filename, a.text, a);
    if (this.local) {
      for (const k of ["metadata", "filters"]) if (a[k] && typeof a[k] === "object") a[k] = JSON.stringify(a[k]);
      const schema = await this.toolSchema(name);
      if (schema?.required?.includes("conversation_id") && !a.conversation_id && name !== "conversation_create") a.conversation_id = await this.conversationFor(a.agent_id);
    }
    return this.rawCall(name, a);
  }

  /** Complete memory listing. Local Meko 1.20261215 ignores page/page_size on MCP memory_get_all and
   *  returns only the newest 20, so when the MCP list is short of "total" the rest is read from the same
   *  local server's REST listing (/api/v1/memories), which pages correctly. */
  async listAllMemories(args = {}) {
    const first = await this.callTool("memory_get_all", { ...args, page: 1, page_size: 100 });
    const items = [...(first.memories || first.results || [])];
    const total = first.total ?? items.length;
    if (!this.local || items.length >= total) {
      let pages = first.total_pages || 1;
      for (let page = 2; page <= pages && page < 50; page++) {
        const r = await this.callTool("memory_get_all", { ...args, page, page_size: 100 });
        items.push(...(r.memories || r.results || [])); pages = r.total_pages || pages;
      }
      return { memories: items, total, source: "mcp" };
    }
    const dp = this.datapackId || first.criteria?.datapack_id || first.datapack_id;
    const all = [];
    for (let page = 1; page < 100; page++) {
      const res = await this.fetch(this.url.replace(/\/mcp\/?$/, "") + "/api/v1/memories?datapack_id=" + encodeURIComponent(dp) + "&scope=memories&q=&page=" + page + "&page_size=100", { headers: { Authorization: "Bearer " + this.apiKey } });
      if (!res.ok) throw new Error("Meko REST memory listing HTTP " + res.status);
      const j = await res.json(); const d = j.data || j;
      all.push(...(d.memories || []));
      if (page >= (d.total_pages || 1)) break;
    }
    this.calls.push({ tool: "rest:memories_list", agent: null, error: false });
    return { memories: all, total: all.length, source: "rest" };
  }

  /** Delete every memory in the current datapack (demo reset on real Meko). */
  async clearMemories() {
    const { memories } = await this.listAllMemories();
    let n = 0;
    for (const m of memories) {
      try { await this.callTool("memory_delete_by_id", { memory_id: m.id, agent_id: m.agent_id, conversation_id: m.conversation_id }); n++; } catch { }
    }
    return n;
  }

  /** Upload a UTF-8 text/markdown file to the datapack knowledge base. */
  async uploadText(filename, text, a = {}) {
    if (this.local) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledgermind-kb-"));
      const file = path.join(dir, path.basename(filename)); fs.writeFileSync(file, text, "utf8");
      try {
        const args = { path: file, agent_id: a.agent_id || "ledgermind-setup" };
        if (this.datapackId) args.datapack_id = this.datapackId;
        args.conversation_id = await this.conversationFor(args.agent_id);
        return await this.rawCall("knowledgebase_upload_file", args);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    const bytes = Buffer.from(text, "utf8");
    const r = await this.callTool("knowledgebase_upload_document", {
      filename, size: bytes.length, content_hash: crypto.createHash("sha256").update(bytes).digest("hex"),
      content_head_base64: bytes.subarray(0, 3072).toString("base64")
    });
    if (r.already_uploaded) return r;
    const url = r.upload_url || r.url || r.presigned_url; if (!url) return r;
    let res;
    if (r.fields) { const fd = new FormData(); for (const [k, v] of Object.entries(r.fields)) fd.append(k, v); fd.append("file", new Blob([bytes]), filename); res = await this.fetch(url, { method: "POST", body: fd }); }
    else res = await this.fetch(url, { method: r.method || "PUT", headers: r.headers || {}, body: bytes });
    return { ...r, upload_status: res.status };
  }

  /** Find or create a datapack by name and route later calls to it. */
  async ensureDatapack(name) {
    if (this.datapackId) return this.datapackId;
    const conv = await this.conversationFor("ledgermind-setup");
    const list = await this.rawCall("datapack_list", { conversation_id: conv });
    const arr = Array.isArray(list) ? list : list.datapacks || list.results || [];
    const found = arr.find(d => (d.datapack_name || d.name) === name);
    if (found) { this.datapackId = found.datapack_id; return this.datapackId; }
    const made = await this.rawCall("datapack_create", { name, conversation_id: conv });
    this.datapackId = made.datapack_id;
    return this.datapackId;
  }
}

export class MekoToolError extends Error {
  constructor(tool, out) { super("Meko tool " + tool + " failed: " + JSON.stringify(out).slice(0, 300)); this.tool = tool; this.out = out; }
}

export function parseRpcBody(text, id) {
  const t = text.trim();
  if (t.startsWith("{")) return JSON.parse(t);
  const msgs = t.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => { try { return JSON.parse(l.slice(5).trim()); } catch { return null; } }).filter(Boolean);
  return msgs.find(m => m.id === id) || msgs[msgs.length - 1] || { error: { message: "empty MCP response" } };
}

function deep(o) {
  if (o && typeof o === "object" && !Array.isArray(o) && typeof o.result === "string" && Object.keys(o).length === 1) { try { return deep(JSON.parse(o.result)); } catch {} }
  return o;
}
export function unwrapToolResult(result) {
  if (!result) return {};
  if (result.structuredContent) return deep(result.structuredContent);
  const txt = (result.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
  try { return deep(JSON.parse(txt)); } catch { return { text: txt }; }
}

/** Normalise memory_search / memory_get_all output from either backend into [{id, memory, metadata, score}]. */
export function normalizeMemories(raw) {
  const r = deep(raw);
  const arr = Array.isArray(r) ? r : r?.results || r?.memories || r?.data?.results || r?.items || [];
  return arr.map(m => ({ id: m.id || m.memory_id, memory: m.memory ?? m.data ?? m.text ?? m.content ?? "", metadata: m.metadata || {}, score: m.score ?? null, raw_similarity_score: m.raw_similarity_score ?? null, created_at: m.created_at, updated_at: m.updated_at, agent_id: m.agent_id }));
}
