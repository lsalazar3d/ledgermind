# HackerEarth submission package – LedgerMind

**Hackathon:** ContextCon: Remember Everything (hosted by YugabyteDB, on HackerEarth)
**Theme to select:** Financial planning

> **Theme mismatch (Dec 16, 2026):** the submission published on HackerEarth on Dec 13 is filed under Challenge 1, *Coding agents and ADLC*. LedgerMind is a bilingual household financial planner with specialist budget, debt, savings, goals and reminders agents. It matches Challenge 5, *Financial planning* ("The Planner That Remembers"): remember the person, plan across areas with specialist agents sharing one context, adapt to a life event, and explain the advice. Challenge 1 is about coding agents sharing project standards across Claude Code, Cursor and Codex, which LedgerMind does not do. **Recommendation: keep/select Financial planning** and change the theme on the existing submission when it is next edited. The HackerEarth submission has not been edited.
**Team:** AI Machine Solutions LLC (team of 1)
**Deadline:** the page lists the hackathon as Nov 7, 2026 – Jan 17, 2027, 8:30 AM – 12:30 PM America/New_York, Submissions close **Jan 17, 2027, 11:59 PM PT (Jan 18, 2:59 AM ET)**; publish earlier. Submissions can be edited until the deadline.

---

## Official rules (read from the hackathon page on Dec 12, 2026)
* **Every project must use Meko** (YugabyteDB's context layer for agents) as its context layer. The page does not ask for raw YugabyteDB/YSQL, pgvector or the Aeon sandbox. Meko stores data in YugabyteDB and is reached over its MCP server (`https://mcp.mekodata.ai/mcp`) with an API key from a free Meko account.
* **Themes:** Coding agents & ADLC, Agentic support, Agentic fraud detection, Agentic marketing, **Financial planning**, Medical record management, Best auditability (open), Token efficiency (open).
* **Financial planning brief:** synthetic household or small-business profile; a planning agent system connected to Meko; **3 or more sessions** showing memory carrying over and the plan adapting to a life event; trace-backed explanations for key recommendations; a what-if planner is encouraged. Synthetic data only.
* **Deliverables:** (1) demo video URL, under 5 minutes; (2) presentation upload; (3) working demo link; (4) public GitHub repo with setup/run instructions; (5) optional documentation (architecture, Meko usage, token or relevance metrics). Then click **Publish Now**.
* **Judging:** Use of Meko 30% (memory, knowledge, datapacks, self-learning loop, conversations, learnings, artifacts, decision tracing, sharing context) · Impact & usefulness 25% · Technical execution 20% · Innovation 15% · Presentation 10%.
* **Prizes ($10,000 total):** Grand $4,000 · Runner-up $2,500 · Second runner-up $1,500 · Best use of shared memory $1,000 · People's choice $1,000.
* Teams of 1–4 people. Any programming language. Extra Meko credits can be requested in the ContextCon Discord.

---

## Project title
**LedgerMind – financial planning that remembers your whole money story (English & Spanish)**

## Short description (1 line)
A bilingual multi-agent family finance planner that keeps a household's income, bills, debts, goals, guardrails and life events in Meko memory across sessions, adapts the plan when life changes, and shows exactly which memories and rules each recommendation came from.

## Problem
Financial planning is a long relationship, but most AI assistants forget everything when the chat ends. Families re-explain income, debts and goals every time; advice ignores what was decided last month; recommendations can't be explained; and bilingual households switch between English and Spanish from one conversation to the next.

## Solution
LedgerMind has five specialist agents (budget, debt, savings, goals, reminders) and a coordinator, all working from **one Meko datapack**:
* **Recall:** one `context_search` per turn across memory, the knowledge base and past conversations.
* **Remember:** facts are extracted deterministically from English or Spanish and stored as **semantic**, **procedural** and **temporal** memories (plus **episodic** decisions). Changed facts are updated in place with `memory_update` and a provenance trail.
* **Plan:** all maths is done in code (surplus, emergency-fund target, month-by-month debt simulation, goal feasibility). Splitting rules come from the datapack **knowledge base** and are cited.
* **Explain:** every recommendation stores its evidence (memory ids, knowledge chunks, calculation) in the saved **conversation** turn. The UI's "Why?" button highlights those memories.
* **Learn:** 👍/👎 feedback becomes a procedural **learning**, so a rejected idea isn't repeated.
* **Artifacts:** each plan is saved as a JSON **artifact**.
* **Memory Inspector:** shows the memory tiers live (edit or forget any memory), recall scores per bucket, step-by-step traces, **with vs. without memory** side by side, **what-if** scenarios and context size per turn.

## Demo story (synthetic household: Ana & Marco)
| Session | Language | What happens | What memory does |
|---|---|---|---|
| 1 · Oct 5, 2026 | EN | Income, bills, two debts, $3,500 savings, a down-payment goal, "never suggest touching Marco's 401k" | 12 memories across tiers. Plan: 70% of the $1,345 surplus to the 24.99% card, 30% to the emergency fund |
| 2 · Nov 9, 2026 | ES | "La renta subió a $1,800", prefers paying the highest interest first. Rejects the spending-trim idea | Rent memory updated in place (was $1,650, with source). Avalanche preference and a learning stored. Plan answers in Spanish without re-asking anything |
| 3 · Dec 12, 2026 | EN | Baby due in March, daycare $1,100/month from June, car insurance renewal $640 due Jan 15 | Life event + future bill + temporal deadline. Plan switches to **resilience mode** (6-month target, 60% to cash). Warns that surplus drops from $1,195 to $95 in June. Adds a reminder. Doesn't repeat the rejected suggestion |

## Meko memory architecture
```mermaid
flowchart LR
  U["Household\n(EN / ES chat)"] --> UI["LedgerMind UI\nchat + Memory Inspector"]
  UI --> API["Node API\n/api/chat · compare · what-if · feedback"]
  API --> CO["Coordinator agent"]
  CO --> BA["Budget agent"] & DA["Debt agent"] & SA["Savings agent"] & GA["Goals agent"] & RA["Reminders agent"]
  subgraph MEKO["Meko context layer (datapack: ledgermind-contextcon)"]
    CS["context_search\n(memory + knowledge + conversations)"]
    MEM["Memory\nsemantic · procedural · temporal · episodic\nmemory_add / memory_update / memory_delete_by_id"]
    KB["Knowledge base\nplanning-rules.md · life-events.md"]
    CONV["Conversations\nconversation_create / conversation_add_message\n(reasoning + plan + evidence = decision trace)"]
    ART["Artifacts\nplan-session-N.json (artifact_put)"]
    TOK["track_token_usage\n(when the optional LLM is used)"]
  end
  MEKO --- YB[("YugabyteDB\n(Meko's storage)")]
  CO -->|recall| CS
  CO -->|remember facts, guardrails, learnings| MEM
  BA & DA & SA & GA -->|cite rules| KB
  CO -->|save turn + trace| CONV
  CO -->|save plan| ART
  CO -.-> TOK
```

| Meko feature | How LedgerMind uses it |
|---|---|
| `context_search` | Recall at the start of every turn (memory + knowledge + conversations) |
| `memory_add` / `memory_update` / `memory_delete_by_id` / `memory_get_all` / `memory_search` | 3-tier household memory with conflict resolution, provenance, and user edit/forget |
| Knowledge base (`knowledgebase_upload_document`, `knowledgebase_search`) | Planning rules and life-event playbook, cited in every recommendation |
| Conversations (`conversation_create`, `conversation_add_message`) | Each session is a conversation. Each turn saves reasoning, plan and evidence (decision trace) |
| Artifacts (`artifact_put`) | Each generated plan saved as JSON |
| Learnings | Feedback stored as procedural learnings that change later plans |
| `track_token_usage` | Records tokens when the optional free-tier LLM is used |
| Datapack | One shared datapack for all agents (`ledgermind-contextcon`) |

## Judging-criteria alignment
* **Use of Meko (30%):** memory (4 tiers, update/delete), knowledge base, conversations as traces, artifacts, learnings loop, shared datapack across 5 agents, `context_search`, token tracking.
* **Impact (25%):** a real, everyday problem for families and solo founders, bilingual from day one, explainable advice with guardrails. Educational, not advice.
* **Technical execution (20%):** no-dependency Node app, deterministic maths, 20 automated tests, one-click demo, the same code path for the offline sandbox and Meko Cloud.
* **Innovation (15%):** provenance-aware conflict resolution, a learning loop from feedback, temporal memory for future-dated bills, with-vs-without memory comparison built into the product.
* **Presentation (10%):** Memory Inspector made for a demo video, plus the 2-minute script below.

## Measured in the demo run (offline sandbox, `docs/demo-run.json`)
Context per turn, estimated at about 4 characters per token: in session 3 the retrieved memory context was **~264 tokens**, compared with **~996 tokens** to replay the full chat history. The gap grows with every session. These are estimates from one small scripted run, not a benchmark.

## 2-minute demo script
1. **0:00–0:15** Title card. "Money assistants forget you. LedgerMind remembers, in English and Spanish, and shows why."
2. **0:15–0:40** Session 1: paste the first message. Memory tab fills (semantic / procedural). Ask "What should we do with our extra money?" Show the plan and the 401k guardrail line.
3. **0:40–1:05** Session 2 in Spanish: "La renta subió a $1,800…" The rent card shows "was $1,650 (session 1)". "¿Cómo va nuestro plan?" Spanish plan, no re-asking. Click 👎 on the spending-trim idea, and a learning appears.
4. **1:05–1:30** Session 3: baby + daycare + insurance renewal. "Update our plan." Resilience mode, the June surplus warning, the reminder, and no trim suggestion. Click **Why?** on the emergency-fund recommendation: memories highlight, rule cited, calculation shown.
5. **1:30–1:45** With vs. without memory tab: a personalised plan next to "I don't know your income…".
6. **1:45–1:55** What-if: +$600/month from two new clients, before/after.
7. **1:55–2:00** Header badge: "Meko Cloud (MCP)". Close on the datapack in the Meko portal.

---

## Files
* Code + README: https://github.com/lsalazar3d/ledgermind (README.md, LICENSE Apache-2.0)
* Architecture: `docs/ARCHITECTURE.md` · Presentation outline: `docs/PRESENTATION.md` · Screenshots: `docs/*.png` · Demo run: `docs/demo-run.json`
* Presentation (8 slides): [`docs/ledgermind-contextcon-v1.pptx`](docs/ledgermind-contextcon-v1.pptx) · PDF: [`docs/ledgermind-contextcon-v1.pdf`](docs/ledgermind-contextcon-v1.pdf)

## Real Meko run (Dec 16, 2026)
LedgerMind now runs against **real local open-source Meko** (release 1.20261215.0, MCP at `http://127.0.0.1:7777/mcp`), not only the mock. `MEKO_LOCAL=1 npm run verify:meko` passes 18/18 checks: connection, datapack, knowledge upload, the 3-session scenario with the same replies as the sandbox, memories persisted and read back from Meko, every memory tagged with the agent that learned it, decision traces stored with reasoning and cross-agent reuse, `context_search` hits, knowledge-base citations, plan artifacts, and the with/without shared-memory comparison. Local Meko stores data in **SQLite (sqlite-vec)**, not YugabyteDB; Meko Cloud is the YugabyteDB-backed deployment. No Meko Cloud account was used.

## Shared memory (Best Use of Shared Memory award)
* Each fact is written by its owner specialist under that agent's `agent_id`, and the memory tag stores `learned_by` (and `updated_by` after changes).
* Each plan trace records, per recommendation, the deciding agent and which agent learned each evidence memory, plus the handoffs (e.g. `ledgermind-budget -> ledgermind-savings`). In session 3, 12 of 22 evidence memories were learned by a different agent.
* `npm run demo` prints a shared-memory view (memory → agent that learned it → agents that reused it) and compares **with shared memory** (5 recommendations) against **without shared memory**, where each specialist sees only its own memories (1 recommendation).

## What's done vs. what's left
Done: working app, Memory Inspector, passing tests (including shared-memory tests), Meko MCP client verified against **real local Meko**, offline sandbox, docs, screenshots, public demo URL (https://ledgermind-demo.lsalazar3d.workers.dev, sandbox backend), demo video file (`docs/ledgermind-demo.mp4`, 3:08).
Left: (a) optional run against Meko Cloud (needs a free Meko account + API key); (b) upload the demo video and add its URL; (c) fix the theme on the published submission if Luis agrees; (d) merge the `meko-real` branch and redeploy the demo if wanted. The public GitHub repo (https://github.com/lsalazar3d/ledgermind) and the 8-slide presentation (`docs/ledgermind-contextcon-v1.pptx` / `.pdf`) are done.

## Minimal checklist for Luis
1. **HackerEarth:** sign in and click *Register* on the ContextCon page (free).
2. **Meko:** create a free Meko account (link in the page FAQ). In the portal, go to Settings → API Keys and create a key. Don't paste it in chat: either set it yourself as `MEKO_API_KEY`, or give it through the secure form so I can run `npm run meko:setup` and the 3-session demo against Meko Cloud.
3. **Demo URL:** pick one: (a) let me reuse or remove one unused project in the `cdl-compare` Vercel team so I can deploy, (b) deploy from the GitHub repo to a free host, or (c) another free Vercel account.
4. **GitHub:** OK a public repo (name suggestion: `ledgermind`) under your account and I'll prepare the push.
5. **Video:** record the 2-minute script above (screen recording + voice) and upload it unlisted on YouTube. Review the presentation: `docs/ledgermind-contextcon-v1.pptx` (PDF: `docs/ledgermind-contextcon-v1.pdf`).
6. **Submit:** HackerEarth → Submit Now → theme *Financial planning* → video URL, presentation, demo link, repo URL, docs → **Publish Now** before Jan 17, 2027, 12:30 PM ET.
