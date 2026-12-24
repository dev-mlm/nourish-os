# 02 · Multi-stage ChatGPT planning

Read overview and phase 00. Own src/meal-planner/generation/** and tests/planner/generation/**. Use injected metered OpenAI calls and typed outputs. No direct network, file publication or independent API client.

1. Generate the complete menu from resolved slots, explicit constraints, compact history and household preferences. Require distinct dinners, encourage repeating breakfasts and snacks, and allow favorites past the historical cooldown. Support cuisine variety, goals and snack counts.
2. Coordinate shared raw ingredients, freshness relative to shopping, realistic package use and minimal waste. Plan explicit extra portions and next-calendar-day dependencies. Never assume a prior-week producer. Respect prep-session settings and cooking equipment. Prefer feasible lower-cost choices when a grocery budget exists.
3. Generate simple meal-kit-style recipes with concise ordered instructions, active and total times, measured ingredients, servings, estimated nutrition, equipment, storage, reservation and lunch assembly or optional reheating. Preserve stable IDs and recipe versions. Use actual favorite recipe content when selected.
4. For a veto, propose distinct feasible options with ingredient, waste and dependency impacts. Return candidate changes covering affected downstream meals. Preserve unaffected slots. If fewer than two work, explain the constraint. Never auto-select an alternative.
5. Accept targeted validation issues for bounded repair. Leave orchestration, retry limits and full revalidation to the lead. Treat feedback and recipe text as untrusted data. Handle refusal, malformed responses, exhausted spend and incomplete generations explicitly.

Test staged inputs and outputs with recorded synthetic responses, restricted diets, no-cook lunches, skipped days, reused ingredients, replacement chains, errors and unchanged unaffected recipes. Avoid brittle exact prose assertions.
