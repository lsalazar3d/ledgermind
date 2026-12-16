// Shared-memory attribution and the with/without shared-memory comparison (offline sandbox).
import test from "node:test";
import assert from "node:assert/strict";
import { LocalMeko } from "../src/stores/local-meko.js";
import { LedgerMind } from "../src/ledgermind.js";
import { ownerOf } from "../src/memory.js";
import { compareShared, sharedMemoryView } from "../src/app.js";
import { SCENARIO } from "../seed/scenario.js";

async function run() {
  const ctx = new LocalMeko();
  await ctx.callTool("knowledgebase_add_text", { filename: "rules.md", text: "## Emergency fund\nUse 3 months of essential expenses." });
  const lm = new LedgerMind(ctx, { env: {} });
  for (const s of SCENARIO) {
    for (const text of s.turns) await lm.turn({ sessionId: s.session, text, date: s.date, title: s.title });
    for (const fb of s.feedback) await lm.feedback({ ...fb, sessionId: s.session, date: s.date });
  }
  return lm;
}

test("facts are owned by the specialist that learns them", () => {
  assert.equal(ownerOf({ kind: "income" }), "budget");
  assert.equal(ownerOf({ kind: "debt" }), "debt");
  assert.equal(ownerOf({ kind: "goal" }), "goals");
  assert.equal(ownerOf({ kind: "deadline" }), "reminders");
  assert.equal(ownerOf({ kind: "preference", key: "debt-method" }), "debt");
});

test("every memory records the agent that learned it", async () => {
  const lm = await run();
  const all = await lm.mem.all();
  assert.ok(all.length >= 18);
  for (const m of all) assert.match(m.learned_by || "", /^ledgermind-/, m.text);
  const rent = all.find(m => m.meta.kind === "bill" && m.meta.key === "rent");
  assert.equal(rent.learned_by, "ledgermind-budget");
  assert.deepEqual(rent.meta.updated_by, ["ledgermind-budget"]);
});

test("plan traces show the savings agent reusing facts learned by budget and debt", async () => {
  const lm = await run();
  const plan = lm.traces.filter(t => t.reuse).at(-1);
  const ef = plan.reuse["savings:emergency-fund"];
  assert.equal(ef.decided_by, "ledgermind-savings");
  const from = new Set(ef.evidence.map(e => e.learned_by));
  assert.ok(from.has("ledgermind-budget") && from.has("ledgermind-debt"));
});

test("without shared memory the siloed specialists lose most recommendations", async () => {
  const lm = await run();
  const c = await compareShared(lm, "2026-12-12");
  assert.ok(c.withSharedMemory.recommendations.length >= 4);
  assert.ok(c.withoutSharedMemory.recommendations.length < c.withSharedMemory.recommendations.length);
  const v = await sharedMemoryView(lm);
  assert.ok(Object.keys(v.by_agent).length >= 4);
});
