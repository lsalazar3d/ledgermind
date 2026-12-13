// LedgerMind UI: chat + Memory Inspector. All user-provided text is rendered with textContent.
const $ = (s) => document.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else if (k === "class") el.className = v; else if (v !== undefined && v !== null) el.setAttribute(k, v); }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j;
}
let STATE = null, CURRENT = null, NEWIDS = new Set();
const TIERS = [
  ["semantic", "Semantic · who you are", "Income, bills, debts, goals, savings, life events. One record per fact; updates keep provenance."],
  ["procedural", "Procedural · how to help you", "Guardrails, preferences and learnings from your feedback."],
  ["temporal", "Temporal · what's coming", "Dated deadlines and renewals."],
  ["episodic", "Episodic · what we decided", "Plan decisions per session (full turns are saved as Meko conversations)."],
];

function sessions() { const s = (STATE?.scenario || []).map(x => ({ id: x.session, date: x.date, title: x.title, turns: x.turns })); s.push({ id: "session-live", date: new Date().toISOString().slice(0, 10), title: "Live session (your own input)", turns: [] }); return s; }
function renderSessionBar() {
  const sel = $("#session"), cur = sel.value; sel.innerHTML = "";
  for (const s of sessions()) sel.append(h("option", { value: s.id }, s.title));
  if (cur) sel.value = cur; onSession();
}
function onSession() {
  const s = sessions().find(x => x.id === $("#session").value) || sessions()[0]; $("#date").value = s.date;
  const chips = $("#chips"); chips.innerHTML = "";
  for (const t of s.turns) chips.append(h("button", { title: t, onclick: () => { $("#text").value = t; } }, "✎ " + t.slice(0, 70) + (t.length > 70 ? "…" : "")));
}

function addMessage(role, text, trace) {
  const box = h("div", { class: "msg " + role }, trace ? h("div", { class: "meta" }, trace.sessionId + " · " + trace.date + " · " + trace.lang.toUpperCase() + " · intent: " + trace.intent + " · " + trace.ms + " ms") : null, text);
  if (trace?.recs?.length) {
    const recs = h("div", { class: "recs" });
    for (const r of trace.recs) recs.append(h("div", { class: "rec" }, h("div", {}, h("b", {}, r.agent + ": "), (trace.lang === "es" ? r.es : r.en)),
      h("div", { class: "row" },
        h("button", { onclick: () => { CURRENT = trace; showTab("trace"); highlight(r.evidence?.memories || []); renderTrace(r.id); } }, "Why? (trace)"),
        h("button", { onclick: () => feedback(r.id, true) }, "👍 keep"),
        h("button", { onclick: () => feedback(r.id, false) }, "👎 don't suggest again"))));
    box.append(recs);
  }
  $("#messages").append(box); $("#messages").scrollTop = 1e9;
}

async function refresh() {
  const before = new Set(Object.values(STATE?.tiers || {}).flat().map(m => m.id));
  STATE = await api("/api/state");
  NEWIDS = new Set(Object.values(STATE.tiers).flat().map(m => m.id).filter(id => before.size && !before.has(id)));
  $("#backend").textContent = STATE.backend === "meko-cloud" ? "● Meko Cloud (MCP)" : "● Offline sandbox (Meko-compatible tools)";
  renderMemory(); renderMetrics(); if (!CURRENT && STATE.traces.length) CURRENT = STATE.traces[STATE.traces.length - 1]; renderRecall(); renderTrace();
}

function renderMemory() {
  const p = $("#panel-memory"); p.innerHTML = "";
  p.append(h("p", { class: "muted" }, "Everything LedgerMind remembers, read live from the context layer (memory_get_all). Edit or forget anything; the next answer changes."));
  const grid = h("div", { class: "tiers" });
  for (const [k, title, hint] of TIERS) {
    const col = h("div", { class: "tier " + k }, h("h3", {}, title + " (" + STATE.tiers[k].length + ")"), h("p", { class: "hint" }, hint));
    for (const m of STATE.tiers[k]) col.append(h("div", { class: "mem" + (NEWIDS.has(m.id) ? " new" : ""), id: "m-" + m.id },
      h("div", {}, m.text),
      h("div", { class: "tags" }, [m.meta.kind, m.meta.key, m.meta.source].filter(Boolean).join(" · "), m.meta.history?.length ? " · " + m.meta.history.length + " earlier version(s)" : ""),
      h("div", { class: "row" },
        h("button", { onclick: async () => { const t = prompt("Edit memory", m.text); if (t) { await api("/api/memory/update", { id: m.id, text: t }); refresh(); } } }, "edit"),
        h("button", { onclick: async () => { if (confirm("Forget this memory?")) { await api("/api/memory/forget", { id: m.id }); refresh(); } } }, "forget"))));
    grid.append(col);
  }
  p.append(grid);
}
function highlight(ids) { document.querySelectorAll(".mem.hl").forEach(e => e.classList.remove("hl")); for (const id of ids) { const e = document.getElementById("m-" + id); if (e) e.classList.add("hl"); } }

function renderRecall() {
  const p = $("#panel-recall"); p.innerHTML = "";
  const t = CURRENT; const step = t?.steps?.find(s => s.step === "recall");
  p.append(h("p", { class: "muted" }, "One context_search per turn queries memory, the knowledge base and past conversations in parallel. Scores are hybrid (semantic + keyword + entity)."));
  if (!step) { p.append(h("p", {}, "Send a message to see what was recalled.")); return; }
  p.append(h("p", {}, "Query: ", h("i", {}, t.input.slice(0, 160)), " · match quality: ", h("b", {}, step.match_quality)));
  for (const [b, label] of [["memory", "Memory"], ["knowledge_base", "Knowledge base"], ["conversation", "Past conversations"]]) {
    const bucket = step.buckets[b]; p.append(h("h4", {}, label + " (" + bucket.status + ")"));
    if (!bucket.hits.length) p.append(h("div", { class: "muted" }, "no hits"));
    for (const x of bucket.hits) p.append(h("div", { class: "hit" }, h("span", { class: "score" }, (x.score ?? 0).toFixed(3)), x.session ? "[" + x.session + "] " : "", x.text));
  }
  const s2 = h("form", { onsubmit: async (e) => { e.preventDefault(); const r = await api("/api/search", { query: s2.q.value }); out.textContent = JSON.stringify(r, (k, v) => typeof v === "string" ? v.replace(/\s*⟦LM.*$/s, "") : v, 2); } }, h("input", { name: "q", placeholder: "Try your own context_search…", style: "flex:1" }), h("button", {}, "Search"));
  const out = h("pre", { class: "box" }); p.append(h("h4", {}, "Ad-hoc search"), s2, out);
}

function renderTrace(focusRec) {
  const p = $("#panel-trace"); p.innerHTML = ""; const t = CURRENT;
  const pick = h("select", { onchange: () => { CURRENT = STATE.traces.find(x => x.id === pick.value); renderTrace(); renderRecall(); } });
  for (const x of STATE?.traces || []) pick.append(h("option", { value: x.id }, x.sessionId + " · " + x.input.slice(0, 50)));
  if (t) pick.value = t.id; p.append(h("div", {}, "Turn: ", pick));
  if (!t) return;
  for (const s of t.steps) {
    const body = h("div", { class: "step" }, h("h4", {}, s.step + (s.tool ? " → " + s.tool : "") + (s.tools ? " → " + s.tools.join(", ") : "")));
    if (s.step === "extract") s.facts.forEach(f => body.append(h("div", { class: "hit" }, "[" + f.tier + "/" + f.kind + "] " + f.text)));
    if (s.step === "memory_write") s.ops.forEach(o => body.append(h("div", { class: "hit" }, o.op.toUpperCase() + " " + o.key + (o.previous ? "  (was: " + o.previous + ")" : ""))));
    if (s.step === "recall") body.append(h("div", { class: "hit" }, "memory hits " + s.buckets.memory.hits.length + ", knowledge hits " + s.buckets.knowledge_base.hits.length + ", conversation hits " + s.buckets.conversation.hits.length + " (" + s.match_quality + ")"));
    if (s.step === "agents") { body.append(h("div", { class: "hit" }, "Allocation: " + JSON.stringify(s.allocation))); s.guardrails.forEach(g => body.append(h("div", { class: "hit" }, "Guardrail: " + g.effect))); if (s.details?.budget?.skipped) body.append(h("div", { class: "hit" }, s.details.budget.skipped)); }
    if (s.step === "persist") body.append(h("div", { class: "hit" }, "saved turn" + (s.artifact ? ", plan artifact " + s.artifact.slice(0, 12) + "…" : "") + (s.episode_id ? ", decision memory " + s.episode_id : "")));
    p.append(body);
  }
  for (const r of t.recs || []) {
    const ev = r.evidence || {};
    const card = h("div", { class: "step", style: focusRec === r.id ? "border-left-color:var(--warn)" : "" }, h("h4", {}, "Recommendation " + r.id),
      h("div", {}, t.lang === "es" ? r.es : r.en), h("div", { class: "hit" }, h("b", {}, "Calculation: "), ev.calc || ""),
      h("div", { class: "hit" }, h("b", {}, "Memories used: "), (ev.memories || []).length + " ", h("button", { onclick: () => { showTab("memory"); highlight(ev.memories || []); } }, "show in memory")));
    for (const k of ev.knowledge || []) card.append(h("div", { class: "hit" }, h("b", {}, "Rule cited: "), k.filename + " — " + k.excerpt));
    p.append(card);
  }
}

async function renderCompare() {
  const p = $("#panel-compare"); p.innerHTML = "";
  p.append(h("p", { class: "muted" }, "Same question, same agents. Left: the agents read the household's memory. Right: they only see this one message, like a stateless chatbot."));
  const q = h("input", { value: "What should we do with our extra money each month?", style: "width:70%" });
  const go = h("button", { class: "primary", onclick: async () => { const r = await api("/api/compare", { text: q.value, date: $("#date").value, lang: /[¿ñ]|como|que/i.test(q.value) ? "es" : "en" }); cols.innerHTML = ""; cols.append(h("div", { class: "box" }, h("h3", {}, "With memory"), r.withMemory.reply), h("div", { class: "box" }, h("h3", {}, "Without memory"), r.withoutMemory.reply)); } }, "Compare");
  const cols = h("div", { class: "cols" }); p.append(h("div", {}, q, " ", go), cols);
}
function renderWhatIf() {
  const p = $("#panel-whatif"); p.innerHTML = ""; const ex = STATE?.whatifExample || {};
  p.append(h("p", { class: "muted" }, "Try a scenario against the remembered plan. Nothing is saved."));
  const label = h("input", { value: ex.label || "", style: "width:60%" }), inc = h("input", { type: "number", value: ex.incomeDelta || 0, style: "width:110px" }), bill = h("input", { type: "number", value: 0, style: "width:110px" });
  const out = h("div", { class: "cols" });
  const go = h("button", { class: "primary", onclick: async () => {
    const r = await api("/api/whatif", { label: label.value, incomeDelta: +inc.value, extraBill: +bill.value ? { label: "New monthly bill", amount: +bill.value } : null, date: $("#date").value });
    const fmt = (x) => "Surplus $" + Math.round(x.totals.surplus) + "/month\nRule: " + (x.allocation?.rule || "-") + "\nEmergency $" + (x.allocation?.emergency || 0) + " · Debt $" + (x.allocation?.debt || 0) + " · Goals $" + (x.allocation?.goals || 0) + "\n\n" + x.recs.map(r => "• " + r.en).join("\n");
    out.innerHTML = ""; out.append(h("div", { class: "box" }, h("h3", {}, "Today"), fmt(r.before)), h("div", { class: "box" }, h("h3", {}, "What if: " + (r.label || "")), fmt(r.after)));
  } }, "Run what-if");
  p.append(h("div", {}, "Scenario ", label), h("div", {}, "Extra monthly income $", inc, "  New monthly bill $", bill, " ", go), out);
}
function renderMetrics() {
  const p = $("#panel-metrics"); p.innerHTML = "";
  p.append(h("p", { class: "muted" }, "Context sent per turn: retrieved memory vs replaying the full chat history. Token counts are estimates (~4 characters per token), measured on this run."));
  const tb = h("table", {}, h("tr", {}, h("th", {}, "Turn"), h("th", {}, "Memory context (est. tokens)"), h("th", {}, "Full-history replay (est. tokens)")));
  for (const t of STATE.traces) tb.append(h("tr", {}, h("td", {}, t.sessionId + ": " + t.input.slice(0, 40) + "…"), h("td", {}, t.tokens?.memoryContext), h("td", {}, t.tokens?.fullHistoryBaseline)));
  p.append(tb);
  if (STATE.selflearning) p.append(h("h4", {}, "Self-learning status"), h("pre", { class: "box" }, JSON.stringify(STATE.selflearning, null, 2)));
}

function showTab(name) { document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === name)); document.querySelectorAll(".panel").forEach(x => x.classList.toggle("on", x.id === "panel-" + name)); if (name === "compare" && !$("#panel-compare").childElementCount) renderCompare(); if (name === "whatif") renderWhatIf(); }
async function feedback(recId, accepted) { await api("/api/feedback", { recId, accepted, sessionId: $("#session").value, date: $("#date").value }); await refresh(); showTab("memory"); }

$("#tabs").addEventListener("click", (e) => { if (e.target.dataset.tab) showTab(e.target.dataset.tab); });
$("#session").addEventListener("change", onSession);
$("#composer").addEventListener("submit", async (e) => {
  e.preventDefault(); const text = $("#text").value.trim(); if (!text) return; $("#text").value = "";
  addMessage("user", text);
  try { const sel = sessions().find(x => x.id === $("#session").value); const t = await api("/api/chat", { sessionId: $("#session").value, text, date: $("#date").value, title: sel?.title }); CURRENT = t; addMessage("bot", t.reply, t); await refresh(); }
  catch (err) { addMessage("bot", "Error: " + err.message); }
});
$("#runDemo").addEventListener("click", async () => {
  $("#runDemo").disabled = true; $("#messages").innerHTML = "";
  try { const r = await api("/api/demo/run", {}); for (const t of r.traces) { addMessage("user", t.input); addMessage("bot", t.reply, t); } CURRENT = r.traces[r.traces.length - 1]; $("#session").value = CURRENT.sessionId; onSession(); await refresh(); }
  catch (err) { addMessage("bot", "Error: " + err.message); } finally { $("#runDemo").disabled = false; }
});
$("#reset").addEventListener("click", async () => { if (!confirm("Clear all sandbox memory?")) return; await api("/api/demo/reset", {}); $("#messages").innerHTML = ""; CURRENT = null; await refresh(); });


await refresh(); renderSessionBar();
