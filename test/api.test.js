import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createApp } from "../src/app.js";
import { LocalMeko } from "../src/stores/local-meko.js";

test("HTTP API and static UI", async (t) => {
  const app = createApp({ env: {}, ctx: new LocalMeko() });
  const srv = http.createServer(app.handle); await new Promise(r => srv.listen(0, r)); t.after(() => srv.close());
  const base = "http://127.0.0.1:" + srv.address().port;
  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, type: r.headers.get("content-type"), body: await r.text() }; };
  const post = async (p, b) => { const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, json: await r.json() }; };
  assert.equal((await get("/api/health")).status, 200);
  const ui = await get("/"); assert.equal(ui.status, 200); assert.match(ui.body, /LedgerMind/);
  assert.match((await get("/app.js")).type, /javascript/);
  assert.equal((await get("/../package.json")).status, 404);
  const demo = await post("/api/demo/run", {}); assert.equal(demo.status, 200); assert.equal(demo.json.traces.length, 6);
  const st = (await post("/api/chat", { sessionId: "live", text: "What do you remember about us?", date: "2026-12-12" })).json; assert.match(st.reply, /Rent \$1,800/);
  const state = (await get("/api/state")); const s = JSON.parse(state.body);
  assert.ok(s.tiers.semantic.length >= 10 && s.tiers.procedural.length >= 3 && s.tiers.temporal.length >= 1 && s.tiers.episodic.length >= 3);
  const cmp = (await post("/api/compare", { text: "What should we do with our extra money each month?", date: "2026-12-12" })).json;
  assert.match(cmp.withMemory.reply, /\$5,500/); assert.match(cmp.withoutMemory.reply, /don't know your income/);
  const wi = (await post("/api/whatif", { label: "two clients", incomeDelta: 600, date: "2026-12-12" })).json;
  assert.equal(Math.round(wi.after.totals.surplus - wi.before.totals.surplus), 600); assert.equal(wi.persisted, false);
  const rule = s.tiers.procedural.find(m => m.meta.kind === "rule");
  assert.equal((await post("/api/memory/forget", { id: rule.id })).status, 200);
  const after = (await post("/api/chat", { sessionId: "live", text: "Update our plan please.", date: "2026-12-12" })).json;
  assert.ok(!/Respected your guardrails/.test(after.reply), "forgotten guardrail no longer applied");
  assert.equal((await get("/api/nope")).status, 404);
});

test("UI script parses and every #id it uses exists in index.html", () => {
  execFileSync(process.execPath, ["--check", "public/app.js"]);
  const html = fs.readFileSync("public/index.html", "utf8"), js = fs.readFileSync("public/app.js", "utf8");
  const ids = [...js.matchAll(/\$\("#([a-zA-Z-]+)/g)].map(m => m[1]).filter(id => !id.startsWith("panel-") || true);
  assert.ok(!html.includes("<\\/"), "no escaped closing tags in HTML");
  assert.match(html, /<script type="module" src="\/app.js"><\/script>/);
  for (const id of new Set(ids)) assert.ok(html.includes('id="' + id + '"'), "missing #" + id);
});
