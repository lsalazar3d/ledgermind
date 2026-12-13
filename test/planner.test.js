import test from "node:test";
import assert from "node:assert/strict";
import { simulateDebts } from "../src/agents/planner.js";
import { createApp } from "../src/app.js";
import { LocalMeko } from "../src/stores/local-meko.js";

test("avalanche never costs more interest than snowball", () => {
  const debts = [{ key: "cc", balance: 4800, apr: 24.99, min: 120 }, { key: "sl", balance: 11500, apr: 5.5, min: 140 }, { key: "small", balance: 900, apr: 9, min: 35 }];
  const av = simulateDebts(debts, 500, (a, b) => b.apr - a.apr), sb = simulateDebts(debts, 500, (a, b) => a.bal - b.bal), min = simulateDebts(debts, 0, (a, b) => b.apr - a.apr);
  assert.ok(av.interest <= sb.interest); assert.ok(av.months < min.months); assert.ok(av.interest < min.interest);
});

test("3-session scenario: plan adapts and respects memory", async () => {
  const app = createApp({ env: {}, ctx: new LocalMeko() });
  const tr = await app.runScenario();
  const plans = tr.filter(t => t.intent === "plan");
  assert.equal(plans.length, 3);
  const alloc = plans.map(p => p.steps.find(s => s.step === "agents").allocation);
  assert.match(alloc[0].rule, /starter fund met/);
  assert.match(alloc[2].rule, /resilience mode/);           // baby expected -> shift to cash
  assert.ok(alloc[2].emergency > alloc[1].emergency);
  // session 2 remembered session 1 without being told again
  assert.match(plans[1].reply, /\$5,500/);
  // rejected suggestion is not repeated in session 3
  assert.ok(plans[1].recs.some(r => r.kind === "trim-variable"));
  assert.ok(!plans[2].recs.some(r => r.kind === "trim-variable"));
  // guardrail honoured and cited
  assert.ok(plans.every(p => p.steps.find(s => s.step === "agents").guardrails.some(g => /Retirement/.test(g.effect))));
  // every recommendation is traceable
  for (const p of plans) for (const r of p.recs) { assert.ok(r.evidence.calc); assert.ok(Array.isArray(r.evidence.memories)); }
  assert.ok(plans[2].recs.find(r => r.kind === "prefund").evidence.knowledge.length > 0);
  assert.ok(plans[2].reminders.some(r => r.dueDate === "2027-01-15"));
  // Spanish in, Spanish out
  assert.equal(plans[1].lang, "es"); assert.match(plans[1].reply, /sobrante/);
});
