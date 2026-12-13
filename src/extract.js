// Deterministic bilingual (EN/ES) fact extractor. Turns a user message into typed facts
// for the three memory tiers. No LLM needed; an optional LLM can only add facts, never numbers it did not see.
import { stripAccents } from "./textutil.js";

const MONTHS = { january: 1, jan: 1, enero: 1, february: 2, feb: 2, febrero: 2, march: 3, mar: 3, marzo: 3, april: 4, apr: 4, abril: 4,
  may: 5, mayo: 5, june: 6, jun: 6, junio: 6, july: 7, jul: 7, julio: 7, august: 8, aug: 8, agosto: 8, september: 9, sep: 9, sept: 9, septiembre: 9,
  october: 10, oct: 10, octubre: 10, november: 11, nov: 11, noviembre: 11, december: 12, dec: 12, diciembre: 12 };
const MONTH_RE = "(" + Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|") + ")";

export function parseMoney(s) {
  const out = []; const re = /\$\s?(\d[\d,]*(?:\.\d+)?)\s?(k\b)?|(\d[\d,]*(?:\.\d+)?)\s?(?:dolares|dollars|usd)\b/gi; let m;
  while ((m = re.exec(s))) { let v = parseFloat((m[1] || m[3]).replace(/,/g, "")); if (m[2]) v *= 1000; out.push({ v, idx: m.index }); }
  return out;
}
function cadence(s) {
  if (/(biweekly|every (two|2) weeks|quincenal|cada (dos|2) semanas)/.test(s)) return "biweekly";
  if (/(a|per|each|every|\/)\s?(week|wk)\b|weekly|(por|a la|cada) semana|semanal/.test(s)) return "weekly";
  if (/(a|per|each|every|\/)\s?(year|yr)\b|annual|yearly|(al|por) ano|anual/.test(s)) return "yearly";
  if (/(a|per|each|every|\/)\s?(month|mo)\b|monthly|(al|por|cada) mes|mensual/.test(s)) return "monthly";
  return null;
}
export function toMonthly(v, cad) { return cad === "yearly" ? v / 12 : cad === "weekly" ? v * 52 / 12 : cad === "biweekly" ? v * 26 / 12 : v; }
const r2 = (x) => Math.round(x * 100) / 100;

function monthDate(s, baseDate) {
  const base = new Date(baseDate + "T12:00:00Z");
  let m = s.match(new RegExp(MONTH_RE + "\\s+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?"));
  let mo, day = 1, yr = null;
  if (m) { mo = MONTHS[m[1]]; day = +m[2]; yr = m[3] ? +m[3] : null; }
  else if ((m = s.match(new RegExp("(?<!\\d)(\\d{1,2}) de " + MONTH_RE + "(?: de (\\d{4}))?")))) { mo = MONTHS[m[2]]; day = +m[1]; yr = m[3] ? +m[3] : null; }
  else if ((m = s.match(new RegExp(MONTH_RE + "(?:\\s+(?:de\\s+)?(\\d{4}))?")))) { mo = MONTHS[m[1]]; yr = m[2] ? +m[2] : null; day = 1; }
  if (!mo) return null;
  if (!yr) { yr = base.getUTCFullYear(); if (new Date(Date.UTC(yr, mo - 1, day)) < base) yr += 1; }
  return yr + "-" + String(mo).padStart(2, "0") + "-" + String(day).padStart(2, "0");
}
const slug = (s) => stripAccents(s.toLowerCase()).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

const BILLS = [
  [/\b(rent|renta|alquiler)\b/, "rent", "Rent", "housing"],
  [/\b(mortgage|hipoteca)\b/, "mortgage", "Mortgage", "housing"],
  [/\b(daycare|childcare|guarderia|cuidado infantil)\b/, "daycare", "Daycare", "childcare"],
  [/\b(car payment|pago del (carro|coche|auto))\b/, "car-payment", "Car payment", "transport"],
  [/\b(groceries|grocery|comida|supermercado|mercado)\b/, "groceries", "Groceries", "food"],
  [/\b(utilities|phone|internet|luz|agua|telefono|servicios)\b/, "utilities-phone", "Utilities and phone", "utilities"],
  [/\b(insurance|seguro)\b/, "insurance", "Insurance", "insurance"],
  [/\b(gas, dining|everything else|todo lo demas|other spending|gastos variables|dining)\b/, "variable-spending", "Everyday variable spending (gas, dining, other)", "variable"],
];

function clauses(text) {
  return text.split(/(?<=[.!?])\s+(?=[A-Z¿¡ÁÉÍÓÚÑ])|\n+/).flatMap(s => s.split(/,\s*(?:and|y|plus|pero|but)\s+|;\s*/i)).map(s => s.trim()).filter(Boolean);
}

/** @returns {Array<object>} facts with {tier, kind, key, text, ...fields} */
export function extractFacts(text, { date = new Date().toISOString().slice(0, 10), session = null } = {}) {
  const facts = [];
  for (const clause of clauses(text)) {
    const s = stripAccents(clause.toLowerCase());
    const money = parseMoney(clause); const cad = cadence(s);
    const pct = (s.match(/(\d+(?:\.\d+)?)\s?%/) || [])[1];

    // Procedural: rules and preferences
    if (/\b(never|don'?t|do not|nunca|no (quiero|sugieras|toques))\b/.test(s) && /(suggest|touch|use|sugier|toc|usar|withdraw|retir)/.test(s)) {
      const retire = /(401k|401\(k\)|retirement|retiro|jubilacion|ira)\b/.test(s);
      facts.push({ tier: "procedural", kind: "rule", key: retire ? "no-retirement-withdrawals" : slug(clause), rule: retire ? "no-retirement-withdrawals" : "custom", text: "Guardrail: " + clause.replace(/^(please|por favor),?\s*/i, "") });
      continue;
    }
    if (/\b(prefer|prefiero|preferimos)\b/.test(s)) {
      if (/(highest interest|interes mas alto|mayor interes|avalanche|avalancha)/.test(s)) { facts.push({ tier: "procedural", kind: "preference", key: "debt-method", value: "avalanche", text: "Preference: pay the highest-interest debt first (avalanche method)." }); continue; }
      if (/(smallest balance|saldo mas pequeno|menor saldo|snowball|bola de nieve)/.test(s)) { facts.push({ tier: "procedural", kind: "preference", key: "debt-method", value: "snowball", text: "Preference: pay the smallest balance first (snowball method)." }); continue; }
      if (/(spanish|espanol)/.test(s)) { facts.push({ tier: "procedural", kind: "preference", key: "language", value: "es", text: "Preference: answer in Spanish." }); continue; }
    }
    // Life events
    if (/\b(baby|bebe|pregnant|embarazada|expecting|esperando un)\b/.test(s)) {
      const when = monthDate(s, date); facts.push({ tier: "semantic", kind: "event", key: "baby", when, text: "Life event: a baby is expected" + (when ? " around " + when : "") + "." }); }
    if (/\b(new job|nuevo trabajo|laid off|despedid|lost (my|his|her) job|perdi(o)? (el|mi) trabajo|raise|aumento de sueldo)\b/.test(s)) {
      const key = /(laid off|despedid|lost|perdi)/.test(s) ? "job-loss" : /(raise|aumento)/.test(s) ? "raise" : "new-job";
      facts.push({ tier: "semantic", kind: "event", key, when: date, text: "Life event (" + key + ") reported on " + date + ": " + clause });
    }
    if (!money.length) continue;
    const amt = money[0].v;

    // Temporal: one-off deadlines with a date
    if (/(due|deadline|must be (claimed|paid|filed)|renewal|renews|vence|fecha limite|hay que pagar)/.test(s) && !cad && monthDate(s, date)) {
      const subj = clause.replace(/\$[\d,.]+/g, "").replace(/\b(our|my|the|is|of|due|must be|claimed|paid|by|on|nuestro|nuestra|el|la|de|vence|el dia)\b/gi, " ");
      const key = slug(subj.replace(new RegExp(MONTH_RE + ".*$", "i"), "")) || "deadline";
      const due = monthDate(s, date);
      facts.push({ tier: "temporal", kind: "deadline", key, amount: amt, dueDate: due, text: "Deadline: " + clause.trim().replace(/\.$/, "") + " (due " + due + ")." });
      continue;
    }
    // Debts
    const debtType = /(credit card|tarjeta)/.test(s) ? ["credit-card", "Credit card"] : /(student loan|prestamo estudiantil)/.test(s) ? ["student-loan", "Student loan"] : /(car loan|prestamo del (carro|auto))/.test(s) ? ["car-loan", "Car loan"] : /(loan|prestamo|debt|deuda)/.test(s) ? ["loan", "Loan"] : null;
    if (debtType && (pct || /(balance|saldo|owe|debemos|debo)/.test(s))) {
      const minM = clause.match(/(?:minimum|minimo|mínimo)[^$\d]*\$?\s?(\d[\d,]*(?:\.\d+)?)/i);
      const min = minM ? parseFloat(minM[1].replace(/,/g, "")) : null;
      const bal = money.find(x => x.v !== min)?.v ?? amt;
      facts.push({ tier: "semantic", kind: "debt", key: debtType[0], label: debtType[1], balance: bal, apr: pct ? +pct : null, min,
        text: "Debt: " + debtType[1] + " balance $" + bal.toLocaleString("en-US") + (pct ? " at " + pct + "% APR" : "") + (min ? ", minimum $" + min + "/month" : "") + "." });
      continue;
    }
    // Goals
    if (/(goal|meta|down payment|enganche|cuota inicial|save .* for|ahorrar .* para|saving for|ahorrando para)/.test(s)) {
      const key = /(house|home|down payment|casa|enganche)/.test(s) ? "house-down-payment" : /(vacation|vacaciones|trip|viaje)/.test(s) ? "vacation" : /(college|universidad|school)/.test(s) ? "college" : /(emergency|emergencia)/.test(s) ? "emergency-fund" : slug(clause).slice(0, 24);
      const deadline = monthDate(s, date);
      facts.push({ tier: "semantic", kind: "goal", key, target: amt, deadline, saved: 0, text: "Goal: save $" + amt.toLocaleString("en-US") + " for " + key.replace(/-/g, " ") + (deadline ? " by " + deadline : "") + "." });
      continue;
    }
    // Savings balance
    if (/(in savings|en ahorros|savings|ahorros|ahorrado|saved up)/.test(s) && /(have|tenemos|tengo|got|hay)/.test(s)) {
      facts.push({ tier: "semantic", kind: "savings", key: "emergency-savings", balance: amt, text: "Savings: $" + amt.toLocaleString("en-US") + " in cash savings (as of " + date + ")." });
      continue;
    }
    // Income
    if (/(take home|salary|paycheck|sueldo|salario|ganamos|gano|earn|we make|i make|brings in|trae|deja|income|ingreso|clients?|clientes?)/.test(s) && !/(rent|renta|bill|pay for)/.test(s)) {
      const side = /(side|business|negocio|freelance|bookkeeping|clients?|clientes?)/.test(s);
      const monthly = r2(toMonthly(amt, cad || "monthly"));
      if (/(what if|que pasa si|y si)/.test(s)) continue;
      facts.push({ tier: "semantic", kind: "income", key: side ? "side-business" : "salary", monthly, variable: side, text: "Income: " + (side ? "side business" : "household take-home pay") + " about $" + monthly.toLocaleString("en-US") + "/month" + (side ? " (variable)" : "") + "." });
      continue;
    }
    // Recurring bills / spending
    const bill = BILLS.find(([re]) => re.test(s));
    if (bill) {
      const monthly = r2(toMonthly(amt, cad || "monthly"));
      const dueDay = +((s.match(/due on the (\d{1,2})|el (?:dia )?(\d{1,2}) de cada mes|vence el (\d{1,2})/) || []).slice(1).find(Boolean) || 0) || null;
      const startM = s.match(new RegExp("(starting( in)?|a partir de|desde)\\s+" + MONTH_RE));
      const startDate = startM ? monthDate(startM[0], date) : null;
      facts.push({ tier: "semantic", kind: bill[3] === "variable" ? "spending" : "bill", key: bill[1], label: bill[2], category: bill[3], monthly, dueDay, startDate,
        text: (bill[3] === "variable" ? "Spending: " : "Bill: ") + bill[2] + " $" + monthly.toLocaleString("en-US") + "/month" + (dueDay ? ", due on day " + dueDay : "") + (startDate ? ", starting " + startDate : "") + "." });
    }
  }
  return facts.map(f => ({ ...f, session, date }));
}

export function detectIntent(text) {
  const s = stripAccents(text.toLowerCase());
  if (/(what if|que pasa si|y si (gano|ganamos|tomo|agrego|perdemos))/.test(s)) return "whatif";
  if (/(what do you (remember|know)|que (recuerdas|sabes)|remember about us)/.test(s)) return "recall";
  if (/^(forget|olvida)\b/.test(s)) return "forget";
  if (/(what should|plan|extra money|dinero extra|que (hago|hacemos|debemos)|como va|how are we doing|update|actualiza|recommend|recomienda|advice|consejo)/.test(s)) return "plan";
  return "inform";
}
