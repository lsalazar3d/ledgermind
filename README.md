# LedgerMind

**A bilingual (English/Spanish) multi-agent financial-planning assistant that remembers a household's whole money story across sessions, using Meko as its context layer.**

Built by AI Machine Solutions LLC for *ContextCon: Remember Everything* (theme: **Financial planning**).

> **Theme note (Dec 16, 2026):** the entry published on HackerEarth on Dec 13 is filed under Challenge 1, *Coding agents and ADLC*. LedgerMind is a household financial planner, so it matches Challenge 5, *Financial planning* ("The Planner That Remembers"), and these docs use that theme. Changing the theme on HackerEarth is a separate edit that has not been made.

> Educational demo. All data is synthetic. Not financial advice.

![Memory Inspector](docs/screenshot-memory-inspector.png)

## Why
Most money assistants forget everything when the chat ends. Families re-explain income, bills and debts every time, advice ignores what was already decided, and recommendations can't be explained. Many households (including Spanish-speaking ones) switch languages between conversations. LedgerMind remembers, adapts when life changes, and shows exactly why it said what it said.

## What it does
* **Remembers across sessions** – income, bills, debts, goals, savings, life events, guardrails and preferences, stored as Meko memories in semantic / procedural / temporal / episodic tiers.
* **Resolves conflicts with provenance** – "La renta subió a $1,800" updates the rent memory in place and keeps the old $1,650 value and where it came from.
* **Specialist agents share one context** – budget, debt, savings, goals and reminders agents all read the same datapack. The coordinator splits the monthly surplus with rules from the knowledge base.
* **Every memory records which agent learned it** – the coordinator routes each fact to its owner agent (income, bills and spending → budget; debts → debt; savings and life events → savings; goals → goals; deadlines → reminders), which writes it under its own `agent_id`. Plan traces then say which agent learned each piece of evidence, e.g. "savings:emergency-fund (ledgermind-savings) reused 9 memories learned by ledgermind-budget …, ledgermind-debt …".
* **With vs. without shared memory** – `npm run demo` compares the full plan with a siloed run where each specialist sees only what it learned itself (5 recommendations vs. 1), and prints a shared-memory view grouped by learning agent. API: `GET /api/shared-memory`, `POST /api/compare-shared`.
* **Adapts to life events** – a baby on the way plus daycare starting in June moves the plan into "resilience mode" (6-month emergency target, more cash, less extra debt payment).
* **Explains every recommendation** – each one lists the memories it used, the knowledge-base rule it cites, and the calculation. The **Why?** button highlights those memories.
* **Learns from feedback** – 👎 on a suggestion stores a learning, and it isn't repeated.
* **Memory Inspector** – watch recall scores per bucket, the step-by-step trace, edit/forget any memory, compare **with vs. without memory**, run **what-if** scenarios, and see context size per turn.
* **$0 to run** – no keys needed for the offline sandbox; Meko's free plan for the real context layer; optional free-tier LLM.

## Quick start (no accounts needed)
```bash
npm test            # extraction, memory tiers, cross-session recall, agents, MCP client, API + UI, shared memory
                    # (the real-Meko test is skipped unless a real Meko is configured)
npm start           # http://localhost:3000  → click "Run 3-session demo"
npm run demo        # runs the 3 sessions headless and writes docs/demo-run.json
```
Requires Node.js 20+ (no npm dependencies).

## Run on real local Meko (no account)
Local open-source Meko (Apache-2.0, https://github.com/yugabyte/meko) runs on your computer and needs no sign-up.
```bash
# install: download a release from GitHub, or: curl -fsSL https://mekodata.ai/install.sh | sh
meko start                                   # MCP at http://127.0.0.1:7777/mcp
MEKO_LOCAL=1 npm run meko:setup              # creates/finds the datapack, uploads seed/knowledge/*.md
MEKO_LOCAL=1 npm run demo                    # 3 sessions + shared-memory view + with/without shared memory
MEKO_LOCAL=1 npm run verify:meko             # 18 checks that LedgerMind works against real Meko
MEKO_LOCAL=1 npm run test:real-meko          # the same checks as a node:test test
MEKO_LOCAL=1 npm start                       # UI on the real local backend
```
The token is read by running `meko token` (set `MEKO_BIN` if it is not on PATH) and is never printed. `POST /api/demo/reset` clears the memories in the local Meko datapack.

Local Meko differences handled by the client: results come wrapped as `{"result": "..."}`; metadata must be JSON strings; most tools need a `conversation_id`; knowledge files upload by path; `memory_update` only works for the agent that wrote the memory; and `memory_get_all` ignores paging and returns only the newest 20 memories, so the full list is read from the same local server's REST listing (`/api/v1/memories`).

**Storage note:** local Meko stores its data in **SQLite (with sqlite-vec)**, not YugabyteDB. Meko Cloud is the deployment built on YugabyteDB. The agents use the same Meko MCP tools either way.

## Run on Meko Cloud
1. Create a free Meko account and an API key (portal → Settings → API Keys).
2. `MEKO_API_KEY=mko_tkn_... npm run meko:setup` – checks the connection, lists tools, creates/finds the `ledgermind-contextcon` datapack and uploads `seed/knowledge/*.md`. (If the scripted upload fails, upload those two files in the Meko portal.)
3. `MEKO_API_KEY=... MEKO_DATAPACK_ID=... npm start` (or `npm run demo`). The header badge shows **Meko Cloud (MCP)**.

Optional: `GROQ_API_KEY` or `GEMINI_API_KEY` for an LLM voice (numbers still come from the agents). See `.env.example`.

## Deploy
`vercel deploy` works as-is (`api/index.js` + `public/`). Without Meko keys the deployment uses an ephemeral sandbox in `/tmp`; set `MEKO_API_KEY` and `MEKO_DATAPACK_ID` in the project's environment variables for persistent memory.

## Project layout
```
src/extract.js            bilingual fact extractor + intent detection
src/memory.js             3-tier memory manager (upsert, conflict resolution, provenance, edit/forget)
src/agents/planner.js     budget, debt, savings, goals, reminders agents + coordinator
src/ledgermind.js         one turn: recall → extract → remember → plan → explain → persist
src/stores/meko-mcp.js    Meko MCP client (Streamable HTTP, JSON-RPC)
src/stores/local-meko.js  offline sandbox with the same tool interface
src/app.js                HTTP API + static UI;  api/index.js for Vercel
public/                   chat + Memory Inspector UI
seed/                     synthetic household scenario + knowledge base
test/                     node:test suites
docs/                     architecture, presentation outline + deck (.pptx/.pdf), screenshots, demo run
```
See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Honest limits
* The extractor is pattern-based. It covers the demo's phrasing and common variations in English and Spanish, not every possible sentence.
* The offline sandbox imitates Meko's tools for local runs only. LedgerMind has been verified against real **local** Meko (see above). It has not been run against Meko Cloud, and Cloud-only features (portal traces, self-learning to-dos) are not shown.
* Local Meko's `track_token_usage` tool is not available, so token tracking only applies on Meko Cloud.
* Token numbers in the Metrics tab are estimates (~4 characters per token).

## Presentation
* 8-slide ContextCon deck: [docs/ledgermind-contextcon-v1.pptx](docs/ledgermind-contextcon-v1.pptx) (PowerPoint, with speaker notes)
* PDF version: [docs/ledgermind-contextcon-v1.pdf](docs/ledgermind-contextcon-v1.pdf)
* Slide outline: [docs/PRESENTATION.md](docs/PRESENTATION.md)

## License
Apache-2.0 © 2026 AI Machine Solutions LLC
