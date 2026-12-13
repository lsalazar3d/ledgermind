// Specialist agents (budget, debt, savings, goals, reminders) plus a coordinator.
// They are deterministic: all arithmetic is done in code, never by an LLM, and every
// recommendation carries an evidence list (memory ids + knowledge-base chunks + the calculation).

const money = (x) => "$" + Math.round(x).toLocaleString("en-US");
const monthsBetween = (a, b) => { const A = new Date(a + "T00:00:00Z"), B = new Date(b + "T00:00:00Z"); return (B.getUTCFullYear() - A.getUTCFullYear()) * 12 + (B.getUTCMonth() - A.getUTCMonth()); };
const addMonths = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

export function buildProfile(memories, asOf) {
  const p = { asOf, incomes: [], bills: [], futureBills: [], spending: [], debts: [], savings: null, goals: [], events: [], rules: [], prefs: {}, learnings: [], deadlines: [], episodes: [] };
  for (const m of memories) {
    const x = { ...m.meta, id: m.id, text: m.text };
    switch (x.kind) {
      case "income": p.incomes.push(x); break;
      case "bill": (x.startDate && x.startDate > asOf ? p.futureBills : p.bills).push(x); break;
      case "spending": p.spending.push(x); break;
      case "debt": p.debts.push(x); break;
      case "savings": p.savings = x; break;
      case "goal": p.goals.push(x); break;
      case "event": p.events.push(x); break;
      case "rule": p.rules.push(x); break;
      case "preference": p.prefs[x.key] = x; break;
      case "learning": p.learnings.push(x); break;
      case "deadline": p.deadlines.push(x); break;
      case "decision": p.episodes.push(x); break;
    }
  }
  return p;
}

function totals(p) {
  const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
  const income = sum(p.incomes, x => x.monthly), bills = sum(p.bills, x => x.monthly), spending = sum(p.spending, x => x.monthly);
  const mins = sum(p.debts, x => x.min), future = sum(p.futureBills, x => x.monthly);
  const surplus = income - bills - spending - mins;
  return { income, bills, spending, mins, future, surplus, essentials: bills + mins, essentialsForward: bills + mins + future, futureSurplus: surplus - future };
}

/** Simulate paying debts with minimums + extra (rolled over as debts close). */
export function simulateDebts(debts, extra, order) {
  let ds = debts.filter(d => d.balance > 0).map(d => ({ key: d.key, bal: d.balance, apr: (d.apr || 0) / 100 / 12, min: d.min || Math.max(25, d.balance * 0.02) }));
  ds.sort(order); let month = 0, interest = 0; const payoff = {};
  while (ds.some(d => d.bal > 0.005) && month < 600) {
    month++; let pool = extra;
    for (const d of ds) if (d.bal > 0) { const i = d.bal * d.apr; interest += i; d.bal += i; }
    for (const d of ds) if (d.bal > 0) { const pay = Math.min(d.min, d.bal); d.bal -= pay; if (d.bal <= 0.005) pool += d.min - pay; }
    for (const d of ds) { if (pool <= 0) break; if (d.bal > 0) { const pay = Math.min(pool, d.bal); d.bal -= pay; pool -= pay; } }
    for (const d of ds) if (d.bal <= 0.005 && !payoff[d.key]) { payoff[d.key] = month; pool += 0; }
    for (const d of ds) if (d.bal <= 0.005 && !d.closed) { d.closed = true; extra += d.min; }
  }
  return { months: month, interest: Math.round(interest), payoff };
}
const AVALANCHE = (a, b) => b.apr - a.apr, SNOWBALL = (a, b) => a.bal - b.bal;

const rejected = (p, kind) => p.learnings.find(l => l.key === "reject:" + kind);

export async function runAgents(p, kb) {
  const t = totals(p); const out = { totals: t, agents: {}, recs: [], warnings: [], reminders: [], guardrails: [] };
  const cite = async (q) => (await kb(q)).filter((h, i) => i === 0 || (h.score || 0) >= 0.3).slice(0, 2).map(h => ({ chunk_id: h.chunk_id || h.document_id, filename: h.filename, excerpt: String(h.content || "").slice(0, 220), score: h.score }));
  const ids = (...arrs) => arrs.flat().filter(Boolean).map(x => x.id).filter(Boolean);

  if (!p.incomes.length) {
    out.recs.push({ id: "coordinator:need-info", agent: "coordinator", kind: "need-info", en: "I don't know your income or bills yet. Tell me your monthly take-home pay, your main bills and any debts (balance, APR, minimum) and I'll build a plan.", es: "Todavía no conozco sus ingresos ni sus gastos. Dígame su ingreso mensual neto, sus gastos principales y sus deudas (saldo, interés, pago mínimo) y armo un plan.", evidence: { memories: [], knowledge: [], calc: "no income facts in memory" } });
    return out;
  }
  // Guardrails (procedural memory)
  for (const r of p.rules) out.guardrails.push({ id: r.id, text: r.text, effect: r.rule === "no-retirement-withdrawals" ? "Retirement-account withdrawals and loans excluded from every option." : "Respected as a hard constraint." });

  // --- Budget agent
  const housing = p.bills.filter(b => b.category === "housing").reduce((s, b) => s + b.monthly, 0);
  const ratio = housing / t.income;
  const budget = { surplus: t.surplus, housingRatio: +(ratio * 100).toFixed(1) };
  out.agents.budget = budget;
  if (ratio > 0.3) out.recs.push({ id: "budget:housing-check", agent: "budget", kind: "housing-check", en: "Housing is " + budget.housingRatio + "% of take-home pay (above the ~30% warning line). No action forced; keep it in mind before adding new fixed costs.", es: "La vivienda es el " + budget.housingRatio + "% del ingreso neto (arriba de la línea de alerta de ~30%). No hay que mudarse; ténganlo en cuenta antes de sumar gastos fijos.", evidence: { memories: ids(p.bills.filter(b => b.category === "housing"), p.incomes), knowledge: await cite("housing cost check 30% take-home"), calc: money(housing) + " / " + money(t.income) + " = " + budget.housingRatio + "%" } });
  const variable = p.spending[0];
  if (variable && !rejected(p, "trim-variable")) {
    const trim = Math.round(variable.monthly * 0.1);
    out.recs.push({ id: "budget:trim-variable", agent: "budget", kind: "trim-variable", amount: trim, en: "Optional: trimming everyday spending by 10% (" + money(trim) + "/month) would add the same amount to the plan.", es: "Opcional: recortar 10% del gasto diario (" + money(trim) + "/mes) sumaría esa cantidad al plan.", evidence: { memories: ids([variable]), knowledge: [], calc: "10% x " + money(variable.monthly) } });
  } else if (variable) out.agents.budget.skipped = "trim-variable suggestion skipped: the household rejected it before (" + rejected(p, "trim-variable").source + ").";
  if (t.surplus <= 0) { out.warnings.push({ en: "Monthly outflows exceed income by " + money(-t.surplus) + ".", es: "Los gastos mensuales superan el ingreso por " + money(-t.surplus) + "." }); return out; }

  // --- Savings agent
  const baby = p.events.find(e => e.key === "baby");
  const variableOnly = p.incomes.length === 1 && p.incomes[0].variable;
  const efMonths = baby || variableOnly ? 6 : 3;
  const efTarget = Math.round(t.essentialsForward * efMonths), starter = Math.round(t.essentials);
  const saved = p.savings?.balance || 0;
  const resilience = !!baby || (t.future > 0 && t.futureSurplus < 0.15 * t.income);
  out.agents.savings = { efMonths, efTarget, starter, saved, resilience };

  // --- Debt agent
  const method = p.prefs["debt-method"]?.value || "avalanche";
  const high = p.debts.filter(d => (d.apr || 0) >= 8);
  const order = method === "snowball" ? SNOWBALL : AVALANCHE;
  let efShare, debtShare, goalShare, rule;
  if (saved < starter) { efShare = high.length ? 0.5 : 1; debtShare = high.length ? 0.5 : 0; goalShare = 0; rule = "below starter emergency fund"; }
  else if (resilience && saved < efTarget) { efShare = high.length ? 0.6 : 1; debtShare = high.length ? 0.4 : 0; goalShare = 0; rule = "resilience mode (" + (baby ? "baby expected" : "upcoming expense") + ")"; }
  else if (high.length) { efShare = saved < efTarget ? 0.3 : 0; debtShare = 1 - efShare; goalShare = 0; rule = "starter fund met, high-interest debt remains"; }
  else { efShare = saved < efTarget ? 0.6 : 0; debtShare = 0; goalShare = 1 - efShare; rule = "no high-interest debt"; }
  const alloc = { emergency: Math.round(t.surplus * efShare), debt: Math.round(t.surplus * debtShare), goals: Math.round(t.surplus * goalShare) };
  out.allocation = { ...alloc, rule };
  const kbSplit = await cite("splitting monthly surplus " + rule);

  if (alloc.emergency > 0) {
    const months = Math.ceil(Math.max(0, efTarget - saved) / alloc.emergency);
    out.recs.push({ id: "savings:emergency-fund", agent: "savings", kind: "emergency-fund", amount: alloc.emergency, en: "Put " + money(alloc.emergency) + "/month into the emergency fund. Target: " + efMonths + " months of essentials = " + money(efTarget) + " (you have " + money(saved) + "; about " + months + " months to get there).", es: "Aparten " + money(alloc.emergency) + "/mes al fondo de emergencia. Meta: " + efMonths + " meses de gastos esenciales = " + money(efTarget) + " (tienen " + money(saved) + "; unos " + months + " meses).", evidence: { memories: ids(p.incomes, p.bills, p.futureBills, p.debts, [p.savings], baby ? [baby] : []), knowledge: [...(await cite("emergency fund target months dependent baby")), ...kbSplit].slice(0, 3), calc: "surplus " + money(t.surplus) + " x " + Math.round(efShare * 100) + "% (" + rule + "); target = " + efMonths + " x essentials " + money(t.essentialsForward) } });
  }
  if (alloc.debt > 0 && high.length) {
    const sim = simulateDebts(p.debts, alloc.debt, order), base = simulateDebts(p.debts, 0, order);
    const other = simulateDebts(p.debts, alloc.debt, method === "snowball" ? AVALANCHE : SNOWBALL);
    const first = [...high].sort((a, b) => method === "snowball" ? a.balance - b.balance : b.apr - a.apr)[0];
    out.agents.debt = { method, first: first.key, highPayoffMonths: sim.payoff[first.key] || sim.months, months: sim.months, interest: sim.interest, interestMinOnly: base.interest, otherMethodInterest: other.interest };
    out.recs.push({ id: "debt:extra-payment", agent: "debt", kind: "extra-payment", amount: alloc.debt, en: "Send an extra " + money(alloc.debt) + "/month to the " + first.label.toLowerCase() + " (" + first.apr + "% APR) using the " + method + " method. All debts paid off in about " + sim.months + " months (" + first.label.toLowerCase() + " in about " + (sim.payoff[first.key] || sim.months) + "); interest about " + money(sim.interest) + " vs " + money(base.interest) + " paying minimums only.", es: "Paguen " + money(alloc.debt) + "/mes extra a la " + (first.key === "credit-card" ? "tarjeta de crédito" : first.label.toLowerCase()) + " (" + first.apr + "% de interés) con el método " + (method === "avalanche" ? "avalancha" : "bola de nieve") + ". Todas las deudas pagadas en unos " + sim.months + " meses; intereses de unos " + money(sim.interest) + " contra " + money(base.interest) + " pagando solo mínimos.", evidence: { memories: ids(p.debts, p.prefs["debt-method"] ? [p.prefs["debt-method"]] : []), knowledge: await cite("debt payoff order avalanche highest APR " + method), calc: "simulated month by month: minimums + " + money(alloc.debt) + " extra, " + method + " order; other method would cost " + money(other.interest) + " interest" } });
  }
  // Future bills (temporal forward look)
  for (const fb of p.futureBills) {
    const monthsUntil = monthsBetween(p.asOf, fb.startDate);
    out.recs.push({ id: "savings:prefund-" + fb.key, agent: "savings", kind: "prefund", en: fb.label + " (" + money(fb.monthly) + "/month) starts " + fb.startDate + ", in about " + monthsUntil + " months. After it starts, monthly surplus drops from " + money(t.surplus) + " to " + money(t.futureSurplus) + ". The plan is in resilience mode to build cash first.", es: fb.label + " (" + money(fb.monthly) + "/mes) empieza el " + fb.startDate + ", en unos " + monthsUntil + " meses. Después, el sobrante mensual baja de " + money(t.surplus) + " a " + money(t.futureSurplus) + ". El plan está en modo resiliencia para juntar efectivo primero.", evidence: { memories: ids([fb], p.incomes, baby ? [baby] : []), knowledge: await cite("pre-fund known future costs daycare before they start"), calc: money(t.surplus) + " - " + money(fb.monthly) + " = " + money(t.futureSurplus) } });
  }
  // --- Goals agent
  for (const g of p.goals) {
    if (!g.deadline) continue;
    const left = Math.max(1, monthsBetween(p.asOf, g.deadline)); const need = Math.max(0, (g.target - (g.saved || 0)) / left);
    const have = alloc.goals / Math.max(1, p.goals.length);
    const feasible = have >= need - 1;
    const realistic = have > 0 ? addMonths(p.asOf, Math.ceil((g.target - (g.saved || 0)) / have)) : null;
    const startAfterDebt = out.agents.debt ? addMonths(p.asOf, out.agents.debt.highPayoffMonths) : null;
    out.recs.push({ id: "goals:" + g.key, agent: "goals", kind: "goal", en: "Goal \"" + g.key.replace(/-/g, " ") + "\": needs " + money(need) + "/month to hit " + money(g.target) + " by " + g.deadline + ". " + (feasible ? "On track with the current plan." : "Not funded yet in this plan (" + money(have) + "/month). " + (realistic ? "At this pace it lands around " + realistic + "." : startAfterDebt ? "It can start getting money once high-interest debt is gone (about " + startAfterDebt + ") or the deadline moves." : "Consider moving the deadline.")), es: "Meta \"" + g.key.replace(/-/g, " ") + "\": necesita " + money(need) + "/mes para llegar a " + money(g.target) + " antes de " + g.deadline + ". " + (feasible ? "Va bien con el plan actual." : "Todavía no tiene fondos en este plan (" + money(have) + "/mes). " + (startAfterDebt ? "Puede empezar cuando se termine la deuda cara (aprox. " + startAfterDebt + ") o si mueven la fecha." : "Consideren mover la fecha.")), evidence: { memories: ids([g]), knowledge: await cite("goal required monthly saving months left deadline"), calc: "(" + money(g.target) + " - " + money(g.saved || 0) + ") / " + left + " months = " + money(need) + "/month; allocated " + money(have) } });
  }
  // --- Reminders agent (temporal memory)
  for (const d of p.deadlines) {
    const days = Math.round((new Date(d.dueDate) - new Date(p.asOf)) / 86400000);
    if (days >= -3 && days <= 90) out.reminders.push({ id: d.id, en: d.text.replace(/^Deadline: /, "") + " (in " + days + " days)", es: "Recordatorio: " + money(d.amount || 0) + " vence el " + d.dueDate + " (en " + days + " días).", dueDate: d.dueDate, days });
  }
  for (const b of p.bills) if (b.dueDay) out.reminders.push({ id: b.id, en: b.label + " " + money(b.monthly) + " is due on day " + b.dueDay + " each month.", es: b.label + " " + money(b.monthly) + " vence el día " + b.dueDay + " de cada mes.", dueDay: b.dueDay });
  return out;
}
