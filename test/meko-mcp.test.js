import test from "node:test";
import assert from "node:assert/strict";
import { MekoMcp, parseRpcBody, normalizeMemories } from "../src/stores/meko-mcp.js";
import { LocalMeko } from "../src/stores/local-meko.js";
import { LedgerMind } from "../src/ledgermind.js";

// A fake Meko MCP server: speaks JSON-RPC over Streamable HTTP (SSE responses) and delegates tools to LocalMeko.
function fakeMeko() {
  const backend = new LocalMeko(); const calls = [];
  const fetchImpl = async (url, init) => {
    const h = init.headers; assert.match(h.Authorization, /^Bearer mko_tkn_test/); assert.ok(h["User-Agent"]); assert.match(h.Accept, /text\/event-stream/);
    const msg = JSON.parse(init.body); calls.push({ method: msg.method, name: msg.params?.name, args: msg.params?.arguments, session: h["Mcp-Session-Id"] });
    let result = {};
    if (msg.method === "initialize") result = { protocolVersion: "2025-06-18", serverInfo: { name: "fake-meko" }, capabilities: { tools: {} } };
    else if (msg.method === "tools/call") { const { datapack_id, ...a } = msg.params.arguments; result = { content: [{ type: "text", text: JSON.stringify(await backend.callTool(msg.params.name, a)) }] }; }
    const body = msg.id === undefined ? "" : "event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\n\n";
    return { ok: true, status: msg.id === undefined ? 202 : 200, headers: { get: (k) => k.toLowerCase() === "mcp-session-id" ? "sess-123" : null }, text: async () => body };
  };
  return { fetchImpl, calls, backend };
}

test("parses SSE and JSON bodies", () => {
  assert.equal(parseRpcBody('{"jsonrpc":"2.0","id":1,"result":{"a":1}}', 1).result.a, 1);
  assert.equal(parseRpcBody('event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"b":2}}\n\n', 2).result.b, 2);
});

test("normalizes several memory result shapes", () => {
  assert.equal(normalizeMemories({ results: [{ id: "a", memory: "x" }] })[0].memory, "x");
  assert.equal(normalizeMemories([{ memory_id: "b", text: "y" }])[0].id, "b");
});

test("handshake, session id and datapack_id injection", async () => {
  const f = fakeMeko(); const m = new MekoMcp({ apiKey: "mko_tkn_test", datapackId: "dp-1", fetchImpl: f.fetchImpl });
  await m.callTool("memory_add", { text: "hello" });
  assert.deepEqual(f.calls.map(c => c.method), ["initialize", "notifications/initialized", "tools/call"]);
  assert.equal(f.calls[2].session, "sess-123"); assert.equal(f.calls[2].args.datapack_id, "dp-1");
});

test("a full LedgerMind turn runs over the MCP client path", async () => {
  const f = fakeMeko(); const ctx = new MekoMcp({ apiKey: "mko_tkn_test", datapackId: "dp-1", fetchImpl: f.fetchImpl });
  await f.backend.callTool("knowledgebase_add_text", { filename: "rules.md", text: "## Emergency fund\nUse 3 months of essential expenses." });
  const lm = new LedgerMind(ctx, { env: {} });
  await lm.turn({ sessionId: "s1", text: "We take home $5,000 a month salary. Rent is $1,500 a month.", date: "2026-10-01" });
  const t = await lm.turn({ sessionId: "s1", text: "What should we do with our extra money?", date: "2026-10-01" });
  assert.match(t.reply, /surplus \$3,500/);
  const used = new Set(f.calls.filter(c => c.name).map(c => c.name));
  for (const tool of ["conversation_create", "context_search", "memory_add", "memory_get_all", "conversation_add_message", "knowledgebase_search", "artifact_put"]) assert.ok(used.has(tool), tool + " used");
});
