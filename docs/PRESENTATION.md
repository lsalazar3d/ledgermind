# LedgerMind – presentation outline (8 slides)

1. **Title** – LedgerMind: financial planning that remembers. ContextCon · Financial planning theme · AI Machine Solutions LLC.
2. **Problem** – Assistants forget between sessions; families re-explain everything; advice ignores past decisions and can't be explained; bilingual households switch languages.
3. **Solution** – Specialist agents (budget, debt, savings, goals, reminders) sharing one Meko datapack; English/Spanish; every recommendation traceable.
4. **How Meko is used** – context_search (recall), memory tiers (semantic/procedural/temporal/episodic) with memory_add/update/delete, knowledge base (planning rules cited), conversations (turns + reasoning + plan + evidence as decision trace), artifacts (plan JSON), learnings from feedback, track_token_usage.
5. **Demo story** – Session 1 (EN): household facts + guardrail → plan. Session 2 (ES): rent rises, avalanche preference → memory updated with provenance; family rejects a suggestion. Session 3 (EN): baby + daycare → resilience mode, new reminder; rejected suggestion not repeated.
6. **Explainability** – "Why?" → memories used + rule cited + calculation; with vs. without memory side by side.
7. **Measured** – Context per turn in the demo run: retrieved memory vs. replaying history (estimates, from docs/demo-run.json). 20 automated tests.
8. **What's next** – Bank-statement import to the knowledge base, shared household members via datapack sharing, reminders by SMS/email.
