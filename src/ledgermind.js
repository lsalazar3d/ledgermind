// LedgerMind orchestrator: one turn = recall -> extract -> remember -> plan (specialist agents) -> explain -> persist.
// Every step is written to a trace that the Memory Inspector shows and that is saved in Meko
// (conversation_add_message reasoning/plan/metadata), so any recommendation can be explained later.
import { extractFacts, detectIntent } from "./extract.js";
import { MemoryManager } from "./memory.js";
import { buildProfile, runAgents } from "./agents/planner.js";
import { detectLang, estimateTokens } from "./textutil.js";
import { polish } from "./llm.js";

const AGENT = { coordinator: "ledgermind-coordinator", budget: "ledgermind-budget", debt: "ledgermind-debt", savings: "ledgermind-savings", goals: "ledgermind-goals" };

export class LedgerMind {
  constructor(ctx, { env = process.env } = {}) { this.ctx = ctx; this.mem = new MemoryManager(ctx); this.env = env; this.traces = []; this.convs = {}; this.turnLog = []; }

  async conversation(sessionId, title) {
    if (!this.convs[sessionId]) {
      const r = await this.ctx.callTool("conversation_create", { session_id: sessionId, title: title || sessionId, agent_id: AGENT.coordinator, metadata: { app: "ledgermind" } });
      this.convs[sessionId] = r.conversation_id || r.id || r.data?.conversation_id;
    }
    return this.convs[sessionId];
  }

  kbSearch() {
    return async (q) => { const r = await this.ctx.callTool("knowledgebase_search", { query: q, limit: 3, agent_id: AGENT.coordinator }); return r.results || r.data?.results || []; };
  }

  /** Plan from memory (memoryEnabled) or from this message alone (the "no memory" baseline). */
  async plan({ asOf, extraFacts = [], memoryEnabled = true, overrides = null }) {
    const memories = memoryEnabled ? await this.mem.all() : extraFacts.map((f, i) => ({ id: "unsaved_" + i, text: f.text, meta: f }));
    let profile = buildProfile(memories, asOf);
    if (overrides) profile = overrides(structuredClone(profile));
    return { profile, result: await runAgents(profile, this.kbSearch()) };
  }

  async turn({ sessionId, text, date, title, memoryEnabled = true }) {
    const t0 = Date.now(); const lang = detectLang(text); const intent = detectIntent(text);
    const trace = { id: "tr_" + Math.random().toString(36).slice(2, 10), sessionId, date, input: text, lang, intent, memoryEnabled, steps: [] };
    const convId = memoryEnabled ? await this.conversation(sessionId, title) : null;

    // 1. Recall: one context_search across memory, knowledge base and past conversations.
    let recall = null;
    if (memoryEnabled) {
      recall = await this.ctx.callTool("context_search", { query: text, limit: 5, agent_id: AGENT.coordinator, conversation_id: convId });
      trace.steps.push({ step: "recall", tool: "context_search", match_quality: recall.match_quality, buckets: summarizeBuckets(recall) });
    }
    // 2. Extract facts deterministically (EN/ES).
    const facts = extractFacts(text, { date, session: sessionId });
    trace.steps.push({ step: "extract", facts: facts.map(f => ({ tier: f.tier, kind: f.kind, key: f.key, text: f.text })) });
    // 3. Remember: upsert into semantic / procedural / temporal memory with conflict resolution.
    const ops = [];
    if (memoryEnabled) for (const f of facts) ops.push({ ...(await this.mem.upsertFact(f, { conversationId: convId, sessionLabel: sessionId + " (" + date + ")" })), tier: f.tier, key: f.kind + ":" + f.key });
    if (ops.length) trace.steps.push({ step: "memory_write", tools: ["memory_add", "memory_update"], ops });

    // 4. Act on intent.
    let draft, planOut = null;
    if (intent === "recall" && memoryEnabled) {
      const tiers = await this.mem.byTier();
      draft = (lang === "es" ? "Esto es lo que recuerdo:\n" : "Here is what I remember:\n") + [...tiers.semantic, ...tiers.procedural, ...tiers.temporal].map(m => "• " + m.text).join("\n");
    } else if (intent === "plan" || intent === "whatif") {
      const { profile, result } = await this.plan({ asOf: date, extraFacts: facts, memoryEnabled });
      planOut = result;
      trace.steps.push({ step: "agents", agents: Object.keys(AGENT).filter(a => a !== "coordinator"), allocation: result.allocation, details: result.agents, guardrails: result.guardrails });
      trace.recs = result.recs; trace.reminders = result.reminders; trace.profileSize = { incomes: profile.incomes.length, bills: profile.bills.length, debts: profile.debts.length, goals: profile.goals.length };
      draft = renderPlan(result, lang, ops);
    } else {
      draft = renderAck(ops, facts, lang);
    }

    // 5. Optional LLM voice (free tier). Numbers stay from the deterministic draft.
    const memContext = (await this.mem.all()).filter(m => m.meta.tier !== "episodic").map(m => m.text).join("\n");
    let reply = draft;
    if (memoryEnabled) {
      const p = await polish(draft, { lang, memoryContext: memContext }, this.env);
      if (p?.text) { reply = p.text; trace.llm = { model: p.model, usage: p.usage }; await this.ctx.callTool("track_token_usage", { conversation_id: convId, name: "answer-polish", model: p.model, ...p.usage }); }
    }

    // 6. Token accounting (estimates, ~4 chars/token): retrieved memory context vs replaying every past turn.
    const history = this.turnLog.map(x => "User: " + x.input + "\nAssistant: " + x.output).join("\n");
    trace.tokens = { memoryContext: estimateTokens(memContext), fullHistoryBaseline: estimateTokens(history), note: "estimated at ~4 characters per token" };

    // 7. Persist: conversation turn (episodic) with reasoning + plan + trace; decision episode; plan artifact.
    if (memoryEnabled) {
      const reasoning = planOut ? "Allocation rule: " + (planOut.allocation?.rule || "n/a") + ". Recommendations cite memory ids and knowledge chunks in metadata.trace." : "Stored/updated facts: " + ops.map(o => o.op + " " + o.key).join(", ");
      const msg = await this.ctx.callTool("conversation_add_message", { conversation_id: convId, input: text, output: reply, agent_id: AGENT.coordinator, reasoning, plan: (planOut?.recs || []).map(r => r.id), metadata: { trace_id: trace.id, recs: (planOut?.recs || []).map(r => ({ id: r.id, evidence: r.evidence })) }, seed: trace.id });
      trace.message_id = msg.message_id || null;
      if (planOut && planOut.allocation) {
        const ep = await this.mem.addEpisode(sessionId + " (" + date + "): plan " + planOut.allocation.rule + "; emergency " + planOut.allocation.emergency + ", debt " + planOut.allocation.debt + ", goals " + planOut.allocation.goals + " per month.", { session: sessionId, date, allocation: planOut.allocation }, convId);
        const art = await this.ctx.callTool("artifact_put", { filename: "plan-" + sessionId + ".json", content_type: "application/json", content_base64: Buffer.from(JSON.stringify({ date, allocation: planOut.allocation, recs: planOut.recs, reminders: planOut.reminders }, null, 2)).toString("base64"), conversation_id: convId, agent_id: AGENT.coordinator });
        trace.steps.push({ step: "persist", tools: ["conversation_add_message", "memory_add", "artifact_put"], episode_id: ep, artifact: art.content_hash || null });
      } else trace.steps.push({ step: "persist", tools: ["conversation_add_message"] });
      this.turnLog.push({ sessionId, input: text, output: reply });
    }
    trace.reply = reply; trace.ms = Date.now() - t0;
    if (memoryEnabled) { this.traces.push(trace); if (this.traces.length > 50) this.traces.shift(); }
    return trace;
  }

  async feedback({ recId, accepted, sessionId, date, note }) {
    const convId = await this.conversation(sessionId);
    const kind = recId.split(":")[1];
    const text = (accepted ? "Learning: household accepted '" : "Learning: household rejected '") + recId + "'" + (note ? " — " + note : "") + ". " + (accepted ? "Keep suggesting it." : "Do not suggest it again unless circumstances change.");
    const r = await this.mem.addLearning((accepted ? "accept:" : "reject:") + kind, text, { value: accepted ? "accepted" : "rejected", source: sessionId + " (" + date + ")", date }, convId);
    return r;
  }
}

function summarizeBuckets(r) {
  const pick = (b, f) => ({ status: b?.status || "n/a", hits: (b?.results || []).slice(0, 5).map(f) });
  return {
    memory: pick(r.memory, h => ({ id: h.id, score: h.score, text: String(h.memory || h.text || "").replace(/\s*⟦LM.*$/s, "").slice(0, 160) })),
    knowledge_base: pick(r.knowledge_base, h => ({ id: h.chunk_id || h.document_id, score: h.score, text: String(h.content || "").slice(0, 120) })),
    conversation: pick(r.conversation, h => ({ id: h.id, session: h.session_id, score: h.score, text: String(h.text || "").slice(0, 120) })),
  };
}

function renderAck(ops, facts, lang) {
  if (!facts.length) return lang === "es" ? "Entendido. Si me cuenta ingresos, gastos, deudas o metas, los recordaré para la próxima sesión." : "Got it. Tell me about income, bills, debts or goals and I'll remember them for next time.";
  const lines = ops.length ? ops.map(o => (o.op === "update" ? (lang === "es" ? "Actualicé: " : "Updated: ") + o.text : o.op === "confirm" ? (lang === "es" ? "Ya lo sabía: " : "Already knew: ") + o.text : (lang === "es" ? "Guardé: " : "Saved: ") + o.text)) : facts.map(f => "• " + f.text);
  return (lang === "es" ? "Listo, lo tengo en memoria:\n" : "Done, I've remembered:\n") + lines.join("\n");
}

export function renderPlan(r, lang, ops) {
  const L = lang === "es" ? "es" : "en"; const out = [];
  const upd = ops.filter(o => o.op === "update");
  if (upd.length) out.push((L === "es" ? "Noté cambios desde la última vez: " : "I noticed changes since last time: ") + upd.map(o => o.text).join("; "));
  if (r.totals?.income) out.push(L === "es" ? "Ingreso " + usd(r.totals.income) + "/mes, gastos y mínimos " + usd(r.totals.income - r.totals.surplus) + ", sobrante " + usd(r.totals.surplus) + "/mes." : "Income " + usd(r.totals.income) + "/month, bills + minimums + spending " + usd(r.totals.income - r.totals.surplus) + ", surplus " + usd(r.totals.surplus) + "/month.");
  for (const w of r.warnings) out.push("⚠ " + w[L]);
  r.recs.forEach((x, i) => out.push((i + 1) + ". " + x[L]));
  if (r.guardrails.length) out.push((L === "es" ? "Respeté sus reglas: " : "Respected your guardrails: ") + r.guardrails.map(g => g.text.replace(/^Guardrail: /, "")).join("; "));
  if (r.reminders.filter(x => x.days !== undefined).length) out.push((L === "es" ? "Recordatorios: " : "Reminders: ") + r.reminders.filter(x => x.days !== undefined).map(x => x[L]).join("; "));
  out.push(L === "es" ? "(Educativo, no es asesoría financiera. Datos sintéticos.)" : "(Educational only, not financial advice. Synthetic data.)");
  return out.join("\n");
}
const usd = (x) => "$" + Math.round(x).toLocaleString("en-US");
