import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { LocalMeko } from "../src/stores/local-meko.js";
import { LedgerMind } from "../src/ledgermind.js";
import { seedKnowledge } from "../src/app.js";
import { SCENARIO } from "../seed/scenario.js";

test("memory survives a full restart (new store + new agent objects)", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lm-")), "store.json");
  { const ctx = new LocalMeko({ file }); await seedKnowledge(ctx); const lm = new LedgerMind(ctx, { env: {} }); await lm.turn({ sessionId: "s1", text: SCENARIO[0].turns[0], date: "2026-10-05" }); }
  const ctx2 = new LocalMeko({ file }); const lm2 = new LedgerMind(ctx2, { env: {} });
  const t = await lm2.turn({ sessionId: "s2", text: "What should we do with our extra money each month?", date: "2026-11-01" });
  assert.match(t.reply, /surplus \$1,345/);
  const recall = t.steps.find(s => s.step === "recall");
  assert.ok(recall.buckets.conversation.hits.length > 0, "past conversation recalled");
  assert.ok(recall.buckets.knowledge_base.hits.length > 0, "knowledge base searched");
});

test("without memory, the same question gets a generic answer", async () => {
  const lm = new LedgerMind(new LocalMeko(), { env: {} });
  const t = await lm.turn({ sessionId: "x", text: "What should we do with our extra money each month?", date: "2026-11-01", memoryEnabled: false });
  assert.match(t.reply, /don't know your income/);
});
