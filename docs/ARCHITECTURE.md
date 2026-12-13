# LedgerMind architecture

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

## One turn, step by step
1. **Recall** – one `context_search` across memory, the knowledge base and past conversations (separate buckets, shown in the Recall tab).
2. **Extract** – a deterministic English/Spanish extractor turns the message into typed facts (income, bill, spending, debt, savings, goal, life event, guardrail, preference, dated deadline). No LLM is needed, so numbers are never hallucinated.
3. **Remember** – each fact is upserted into its tier. If a fact with the same key exists and the value changed (rent $1,650 → $1,800), LedgerMind calls `memory_update`, keeps the old value in a provenance trail (`history`, `source`, `observed`) and tells the user what changed. Identical facts are confirmed, not duplicated.
4. **Plan** – the coordinator builds a household profile from memory and runs five specialist agents (budget, debt, savings, goals, reminders). All maths (surplus, emergency-fund target, month-by-month debt simulation, goal feasibility) is in code.
5. **Explain** – every recommendation carries `evidence`: the memory ids it used, the knowledge-base chunks it cites (via `knowledgebase_search`), and the calculation. The UI's "Why?" button highlights those memories.
6. **Persist** – the turn is saved with `conversation_add_message` (input, output, reasoning, plan, evidence in metadata); the decision is saved as an episodic memory; the plan JSON is saved with `artifact_put`.
7. **Learn** – 👍/👎 on a recommendation writes a procedural *learning*. A rejected suggestion is not repeated (session 3 skips the spending-trim idea the family rejected in session 2) and the trace says why.

## The three memory tiers (plus episodic)
| Tier | What it holds | Meko primitive |
|---|---|---|
| Episodic | every turn (with reasoning/plan/evidence) and one decision summary per plan | conversations + `memory_add` |
| Semantic | income, bills, debts, savings, goals, life events; one record per key, updated in place with provenance | `memory_add` / `memory_update` |
| Procedural | guardrails ("never suggest touching the 401k"), preferences (avalanche), learnings from feedback | `memory_add` / `memory_update` |
| Temporal | dated deadlines and renewals, future-start bills (daycare from June) | `memory_add` + date fields |

Shared knowledge (planning rules, life-event playbook) lives in the datapack knowledge base and is cited, not copied into every prompt.

## Two interchangeable backends
* **Meko Cloud** (`MEKO_API_KEY` + `MEKO_DATAPACK_ID`): `src/stores/meko-mcp.js` speaks MCP Streamable HTTP (JSON-RPC) to `https://mcp.mekodata.ai/mcp`.
* **Offline sandbox** (no keys): `src/stores/local-meko.js` implements the same tool names and argument shapes over a local JSON file with hashed bag-of-words embeddings and hybrid (semantic + keyword + entity) scoring. It exists so anyone can run the demo with no account. It is not Meko.

Both pass the same agent code path; `test/meko-mcp.test.js` runs a full turn through the MCP client against a fake MCP server.

## Optional LLM
Set `GROQ_API_KEY` or `GEMINI_API_KEY` (free tiers) to let a model rephrase the answer warmly. The prompt forbids new numbers, and the deterministic draft is kept in the trace. Usage is reported to Meko with `track_token_usage`.
