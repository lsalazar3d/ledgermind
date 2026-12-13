import test from "node:test";
import assert from "node:assert/strict";
import { extractFacts, detectIntent, parseMoney } from "../src/extract.js";
import { SCENARIO } from "../seed/scenario.js";

test("parses money in many forms", () => {
  assert.deepEqual(parseMoney("$1,800 and $2.5k and 300 dollars").map(x => x.v), [1800, 2500, 300]);
});

test("session 1 (EN) extracts typed facts for all tiers", () => {
  const f = extractFacts(SCENARIO[0].turns[0], { date: "2026-10-05" });
  const by = (k, key) => f.find(x => x.kind === k && x.key === key);
  assert.equal(by("income", "salary").monthly, 4600);
  assert.equal(by("income", "side-business").monthly, 900);
  assert.equal(by("bill", "rent").monthly, 1650);
  assert.equal(by("bill", "rent").dueDay, 1);
  assert.deepEqual([by("debt", "credit-card").balance, by("debt", "credit-card").apr, by("debt", "credit-card").min], [4800, 24.99, 120]);
  assert.deepEqual([by("debt", "student-loan").balance, by("debt", "student-loan").apr, by("debt", "student-loan").min], [11500, 5.5, 140]);
  assert.equal(by("savings", "emergency-savings").balance, 3500);
  assert.equal(by("goal", "house-down-payment").target, 6000);
  assert.equal(by("goal", "house-down-payment").deadline, "2027-12-01");
  assert.equal(by("rule", "no-retirement-withdrawals").tier, "procedural");
  assert.equal(by("spending", "variable-spending").monthly, 900);
});

test("session 2 (ES) extracts rent change and a preference", () => {
  const f = extractFacts(SCENARIO[1].turns[0], { date: "2026-11-09" });
  assert.equal(f.find(x => x.key === "rent").monthly, 1800);
  assert.equal(f.find(x => x.key === "debt-method").value, "avalanche");
});

test("session 3 extracts life event, future bill and a dated deadline", () => {
  const f = extractFacts(SCENARIO[2].turns[0], { date: "2026-12-12" });
  assert.equal(f.find(x => x.kind === "event").when, "2027-03-01");
  const dc = f.find(x => x.key === "daycare"); assert.equal(dc.monthly, 1100); assert.equal(dc.startDate, "2027-06-01");
  const dl = f.find(x => x.kind === "deadline"); assert.equal(dl.tier, "temporal"); assert.equal(dl.dueDate, "2027-01-15"); assert.equal(dl.amount, 640);
});

test("cadence converts yearly and biweekly income to monthly", () => {
  assert.equal(extractFacts("I earn $60,000 a year salary.")[0].monthly, 5000);
  assert.equal(extractFacts("My paycheck is $2,000 every two weeks.")[0].monthly, 4333.33);
});

test("intent detection (EN/ES)", () => {
  assert.equal(detectIntent("What should we do with our extra money each month?"), "plan");
  assert.equal(detectIntent("¿Cómo va nuestro plan?"), "plan");
  assert.equal(detectIntent("What do you remember about us?"), "recall");
  assert.equal(detectIntent("Rent is $1,500 a month."), "inform");
});
