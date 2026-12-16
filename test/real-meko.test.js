// Runs the real-Meko verification when a real Meko is reachable (MEKO_LOCAL=1, MEKO_MCP_URL or MEKO_API_KEY).
// Skips otherwise, so `npm test` stays offline.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mekoConfigFromEnv } from "../src/app.js";
import { MekoMcp } from "../src/stores/meko-mcp.js";

let reachable = false, why = "no real Meko configured (set MEKO_LOCAL=1 for local open-source Meko)";
try {
  const cfg = mekoConfigFromEnv();
  if (cfg) { await new MekoMcp(cfg).listTools(); reachable = true; }
} catch (e) { why = "Meko not reachable: " + String(e.message).slice(0, 80); }

test("LedgerMind passes every check against real Meko", { skip: !reachable && why, timeout: 180000 }, () => {
  const r = spawnSync(process.execPath, ["scripts/verify-real-meko.js"], { encoding: "utf8", env: process.env });
  if (r.status !== 0) console.log(r.stdout, r.stderr);
  assert.equal(r.status, 0, "verify-real-meko failed");
  assert.match(r.stdout, /checks passed/);
});
