// MekoMcp: talks to the Meko MCP server (https://mcp.mekodata.ai/mcp) over MCP
// Streamable HTTP (JSON-RPC 2.0) with a Meko API key. Same callTool(name, args)
// interface as LocalMeko, so the agents do not care which backend is active.
import crypto from "node:crypto";

export class MekoMcp {
  constructor({ apiKey, datapackId, url = "https://mcp.mekodata.ai/mcp", userAgent = "ledgermind/0.1", fetchImpl = globalThis.fetch } = {}) {
    if (!apiKey) throw new Error("MEKO_API_KEY is required for the Meko backend");
    this.name = "meko-cloud"; this.apiKey = apiKey; this.datapackId = datapackId; this.url = url; this.ua = userAgent; this.fetch = fetchImpl;
    this.sessionId = null; this.nextId = 1; this.ready = null;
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
  async listTools() { await this.init(); return this.rpc("tools/list", {}); }
  async callTool(name, args = {}) {
    await this.init();
    const a = { ...args }; if (this.datapackId && !a.datapack_id && name !== "datapack_create") a.datapack_id = this.datapackId;
    if (name === "knowledgebase_add_text") return this.uploadText(a.filename, a.text);
    const result = await this.rpc("tools/call", { name, arguments: a });
    const out = unwrapToolResult(result);
    if (result && result.isError) throw new Error("Meko tool " + name + " failed: " + JSON.stringify(out).slice(0, 300));
    return out;
  }
  /** Upload a UTF-8 text/markdown file to the datapack knowledge base via the presigned-URL flow. */
  async uploadText(filename, text) {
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
}

export function parseRpcBody(text, id) {
  const t = text.trim();
  if (t.startsWith("{")) return JSON.parse(t);
  const msgs = t.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => { try { return JSON.parse(l.slice(5).trim()); } catch { return null; } }).filter(Boolean);
  return msgs.find(m => m.id === id) || msgs[msgs.length - 1] || { error: { message: "empty MCP response" } };
}

export function unwrapToolResult(result) {
  if (!result) return {};
  if (result.structuredContent) return result.structuredContent;
  const txt = (result.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
  try { return JSON.parse(txt); } catch { return { text: txt }; }
}

/** Normalise memory_search / memory_get_all output from either backend into [{id, memory, metadata, score}]. */
export function normalizeMemories(raw) {
  const arr = Array.isArray(raw) ? raw : raw?.results || raw?.memories || raw?.data?.results || raw?.items || [];
  return arr.map(m => ({ id: m.id || m.memory_id, memory: m.memory ?? m.text ?? m.content ?? "", metadata: m.metadata || {}, score: m.score ?? null, raw_similarity_score: m.raw_similarity_score ?? null, created_at: m.created_at, updated_at: m.updated_at, agent_id: m.agent_id }));
}
