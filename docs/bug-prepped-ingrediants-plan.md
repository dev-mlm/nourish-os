# Implementation plan for prepared ingredients on shopping lists

[Issue report](bug-prepped-ingrediants.md) · Reproduction fixture [week of December 28, revision 1](../data/meal-plans/2026-12-28.json)

## Decision

Enforce the rule in planner validation before review and publication. A shopping line must describe the amount to buy. A cooking step or reservation elsewhere cannot cancel a PURCHASE line because the grocery projection still counts it. Fix the recipe at the source and leave the cart and PDF generators unchanged.

| Intended use | Valid representation |
| --- | --- |
| Cook during this meal | Measure raw or dry inputs as PURCHASE or configured PANTRY staples. Describe cooking and any cooling in the steps. Include elapsed time. |
| Use food cooked yesterday | The producer measures the inputs, cooks extra, records a component with yield and reserved amount, and gives storage instructions. The consumer uses PREPARED with the matching component ID, amount and unit. |
| No feasible preparation route | Choose a compatible dish or reject the draft. Lunch must remain ready to eat. |

Keep dedicated prep sessions disabled. Existing next-day reservations work independently of that setting. Treat repeated-meal batching as a separate issue. Preserve historical plans, approvals, preferences, carts and artifacts.

## 1. Capture the failure before changing behavior

In `tests/planner/validation/validation.test.mjs`, copy the five offending lines into small valid fixtures. Test each independently so unrelated weekly checks cannot mask failures. Also replay the archived plan read-only with matching week and configuration and filter for the new issue code.

| Slot | Evidence | Expected correction |
| --- | --- | --- |
| Tue lunch | cooked chicken breast in both fields | Reserve matching chicken from Monday or change lunch. Fully served thighs cannot supply breast. |
| Tue dinner | name rice, display 2 cans cooked rice | Measure dry rice, cook it and update the unit. |
| Thu and Fri lunches | name couscous, display cooked couscous, chilled | Require a valid previous-day producer for each lunch or change the dish. A Wednesday reservation cannot cover Friday. |
| Sat dinner | cooked rice, chilled | Reserve Friday rice or choose a feasible recipe within the time limit. Tuesday rice is ineligible. |

## 2. Add a deterministic validation error

- In `src/meal-planner/validation/checks.ts`, add a pure predicate for prepared inputs. Check name and display independently after case, whitespace and hyphen normalization. Match whole terms such as cooked, precooked, leftover(s) and reserved. Cover chilled grains and proteins with explicit noun patterns. Avoid blanket matches on chilled retail foods, slicing, shredding or chopping.
- In the raw-line loop in `validation/index.ts`, emit one `prepared_input` error per offending line with the indexed line path, slot ID and recipes scope. Check PANTRY too so staple classification cannot hide a display-only violation. Keep existing component accounting for PREPARED lines.
- Reject a prepared purchase even if steps mention cooking or a component shares its name. Explain how to replace it. Never strip adjectives or infer dry weights from cooked quantities.
- Test mixed case, punctuation, pre-cooked, name-only and display-only matches, duplicate evidence, unrelated cooking steps and duplicate purchases beside a valid reservation. Preserve uncooked rice, dry couscous, canned beans, sliced turkey, shredded cheese and chilled yogurt. Verify valid same-meal cooking and linked next-day use pass.
- This guard detects explicit prepared wording. It cannot prove arbitrary free-text steps produce a dish. Keep the initial vocabulary covered by fixtures and document any intentional retail exceptions before allowing them.

## 3. Prevent recurrence and guide repair

Update `src/meal-planner/generation/index.ts` across menu, coordination, shared recipe rules and repair guidance.

1. Plan ready-to-eat lunches alongside the previous dinner. Encourage compatible extra portions when useful. Keep empty reservations valid for independent dishes. Show one measured producer/consumer example and one same-meal dry rice example.
2. Require raw shopping quantities in both fields. Include cooking, cooling, reservation and storage instructions where applicable. Preserve existing limits on time, equipment, fixed favorites, yield and next-calendar-day use.
3. Add targeted guidance in `src/meal-planner/generation/reuse.ts` for `prepared_input`. Repair receives a fixed allocation schedule. Use an available allocation or cook from raw where allowed. Otherwise change the dish. Do not invent links, reset unrelated reservations or merely rename an ingredient. Update quantities, units, steps, timing and nutrition together.
4. In `tests/planner/generation/stages.test.mjs`, exercise mocked generation and repair for a dinner, an unlinked lunch, repeated lunches and a valid linked pair. Confirm replacement options preserve existing routes and invalid options are filtered.

## 4. Verify publication and downstream results

- In `tests/planner/integration/lifecycle.test.mjs`, use mocked model responses and temporary storage. Verify a corrected draft reaches review and still requires approval. Two unsuccessful repair rounds must leave no reviewable invalid draft, new published plan, cart snapshot or card eligibility. Check revalidation of a pending invalid draft before approval.
- In grocery tests, assert that the producer's measured input is counted once, the consumer adds no purchase, and same-meal dry rice uses the corrected amount and unit. Inspect rendered recipe text for producer instructions and consumer allocation.
- Run the repository checks from the root with Node 22.

```sh
npm run typecheck
node --test tests/*.test.mjs
node --import tsx --test tests/planner/*/*.test.mjs
```

**Release criteria** — The archived plan produces exactly five prepared_input errors across five slots. Corrected fixtures pass, invalid drafts cannot publish, and the shopping list and cards agree on who prepares each input. Verify with local fixtures before any paid generation. No migration or automatic regeneration of the approved week is required.
