# 04 · Household memory and recipe library

Read overview and phase 00. Own src/meal-planner/memory/** and tests/planner/memory/**. Implement pure history queries and event reducers. The lead persists results.

- Build compact context from the configured four to six prior calendar weeks of accepted plans. Ignore drafts, rejected revisions, future meals and superseded records. Handle missing weeks without extending the window. Distinguish planned from reported consumption.
- Compare stable recipe IDs and normalized signatures including main ingredients, method and cuisine to detect renamed duplicates. Expose evidence for similarities. Keep permanent, versioned household favorites with exact ingredients and instructions. Favorite status bypasses historical cooldown only.
- Consume household meal ratings, free-text notes, explicit favorites and removals, grocery substitutions and unused ingredients. Track source event IDs, counts, recency and confidence. Preserve raw evidence. Treat substitutions and waste as contextual signals, not conclusive dislikes. Never infer inventory or silently change hard rules, grocery preferences or allergies.
- Produce bounded preference summaries. Missing feedback leaves memory usable. Replayed events must be idempotent. Keep favorite records accessible outside active history.

Test window edges, skipped weeks, renamed meals, favorite retention and removal, contradictory feedback, replay, substitutions, waste, no feedback and changed restrictions. Demonstrate how a review affects subsequent planning context.
