import test from "node:test";
import assert from "node:assert/strict";
import { LocalMeko } from "../src/stores/local-meko.js";
import { MemoryManager, encodeMemory, decodeMemory } from "../src/memory.js";

test("encode/decode round-trips the metadata tag", () => {
  const raw = encodeMemory("Bill: Rent $1,800/month.", { tier: "semantic", kind: "bill", key: "rent", monthly: 1800 });
  const d = decodeMemory(raw); assert.equal(d.text, "Bill: Rent $1,800/month."); assert.equal(d.meta.monthly, 1800);
});

test("upsert adds, confirms, then updates with provenance and history", async () => {
  const mm = new MemoryManager(new LocalMeko());
  const f = (v, date) => ({ tier: "semantic", kind: "bill", key: "rent", monthly: v, label: "Rent", category: "housing", text: "Bill: Rent $" + v + "/month.", date });
  assert.equal((await mm.upsertFact(f(1650, "2026-10-05"), { sessionLabel: "s1" })).op, "add");
  assert.equal((await mm.upsertFact(f(1650, "2026-10-20"), { sessionLabel: "s1b" })).op, "confirm");
  const u = await mm.upsertFact(f(1800, "2026-11-09"), { sessionLabel: "s2" });
  assert.equal(u.op, "update"); assert.match(u.text, /was: Bill: Rent \$1650/);
  const all = await mm.all(); assert.equal(all.length, 1);
  assert.equal(all[0].meta.monthly, 1800); assert.equal(all[0].meta.history.length, 1); assert.equal(all[0].meta.source, "s2");
});

test("edit and forget change what is remembered", async () => {
  const mm = new MemoryManager(new LocalMeko());
  const r = await mm.upsertFact({ tier: "procedural", kind: "rule", key: "x", text: "Guardrail: never sell the car." }, { sessionLabel: "s1" });
  await mm.edit(r.id, "Guardrail: never sell the truck.");
  assert.equal((await mm.all())[0].text, "Guardrail: never sell the truck.");
  await mm.forget(r.id); assert.equal((await mm.all()).length, 0);
});

test("hybrid search finds English memories from a Spanish query", async () => {
  const mm = new MemoryManager(new LocalMeko());
  await mm.upsertFact({ tier: "semantic", kind: "bill", key: "rent", monthly: 1800, text: "Bill: Rent $1,800/month." }, { sessionLabel: "s" });
  await mm.upsertFact({ tier: "semantic", kind: "goal", key: "vacation", target: 2000, text: "Goal: save $2,000 for vacation." }, { sessionLabel: "s" });
  const hits = await mm.search("¿cuánto pagamos de renta?");
  assert.equal(hits[0].meta.key, "rent");
});
