# Prevent repeated meals and recover from stalled planner repairs

## Evidence and goal

The January 4, 2027 draft failed after two repair rounds. The plan job in `logs_140941891742.zip` recorded the following error counts across 14 affected slots. Thursday lunch had two errors at each checkpoint.

| Checkpoint | History cooldown | Duplicate dinner | Lunch cooking | Prepared input | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial validation | 13 | 0 | 2 | 0 | 15 |
| After round 1 | 13 | 0 | 1 | 1 | 15 |
| After round 2 | 12 | 1 | 1 | 1 | 15 |

Tuesday lunch traded a cooking violation for a prepared input. Saturday dinner traded a history conflict for a duplicate dinner. The logs identify slots and rules but omit recipe content and the matching history fields. Use synthetic recipes to reproduce these transitions. Do not claim an exact replay of the model output.

**Goal** — prevent obvious conflicts before recipe generation, replace conflicting dishes during repair, and keep invalid plans out of review. Preserve the two-round limit, weekly spend cap, approval flow, and existing household settings.

## 1. Make each conflict actionable

Start in `src/meal-planner/validation/index.ts`, `memory/index.ts` and `contracts/index.ts`. Add tests in `tests/planner/validation/validation.test.mjs` and `memory/history.test.mjs`.

- Factor out the existing normalized title comparison and use it in menu checks and full validation. Keep the production similarity key based on cuisine, method and ingredient names. Keep title, recipe ID and similarity key as independent reasons for a match.
- Track the first dinner slot for each identifier. For a duplicate, target the later slot and provide the earlier slot as a read-only reference. Preserve the exact saved-favorite exemption for history only. Even favorite dinners must be distinct.
- Add optional structured conflict details to the strict Issue contract. Record matching fields and history entry indices or conflicting dinner slots. Resolve indices against the same in-memory context for repair. Keep reference slots out of editable slotIds. Do not persist private recipe text in diagnostics.
- Verify title-only, ID-only and key-only conflicts, multiple matches, history cutoff boundaries, changed favorites and repeated dinners. Use the real similarity function in these tests.

## 2. Catch conflicts before planning components

Update `generation/index.ts` and `tests/planner/generation/stages.test.mjs`.

1. After slot ordering and favorite resolution, check normalized menu titles against active history and other dinners. Check known favorite IDs for duplicate dinners. Defer comparisons that require ingredients, final recipe identity or exact favorite content to full validation.
2. Use the existing menu retry for correctable conflicts. Send affected slots, relevant historical titles and competing dinner slots as structured data. Request distinct alternatives and preserve unaffected selections. Recheck the complete menu. Share the existing two-attempt limit with shape and unknown-favorite retries.
3. If a definite conflict persists, stop before component and recipe calls with a specific safe reason and affected slots. Test that no downstream calls occur. A title-only precheck must allow a selected exact favorite through to full verification.

**Snack policy decision** — retain the configured six-week history window across meal types. Continue allowing repeated breakfasts and snacks within the proposed week. Choose a new eligible snack once and reuse it for compatible slots. Changing cross-week snack eligibility would require a separate household policy decision.

## 3. Replace conflicting dishes and protect lunch feasibility

Update `generation/index.ts`, `generation/reuse.ts`, and `generation/identity.ts`. Test with mocked responses in the generation suite.

- Give cooldown and dinner errors explicit replacement instructions that override the general minimal-edit prompt. Supply the matching historical meal, match reasons and other scheduled dinners as data. Require a distinct dish with meaningful changes to ingredients or method and a distinct title. Renaming, changing quantities or assigning a new ID alone cannot establish eligibility.
- Preserve the existing new-identity path for replacements and versioning for edits. Keep unaffected recipes and saved favorites immutable. Keep valid repeated breakfast and snack copies synchronized when their constraints and conflicts match.
- Combine all errors for a slot into one request. For Thursday lunch, require a novel cold assembly. For Tuesday lunch, require a valid supplied PREPARED portion or a feasible ready-to-eat alternative. Never move cooking into lunch or substitute a cooked shopping line. Preserve the configured microwave rule.
- Keep valid allocations fixed where feasible. If replacement requires removing a batch, include its producer and all consumers in the editable set, remove only the affected links and rebuild from measured inputs. Never invent a reservation or leave consumers without a source. Test a linked dinner and lunch across the 12-slot batch boundary.
- Include earlier corrected dinners when building subsequent batches. Revalidate the assembled week for cross-batch collisions, timing, shopping quantities and all other existing constraints.

## 4. Change strategy when a repair stalls

Update `integration/index.ts`, the repair port in `contracts/index.ts`, `integration/diagnostics.ts` and `trace.ts`.

- Compare blocking issues by slot and code after each full validation. Track persistent, cleared and introduced errors, plus slots that remain invalid under a different code. Do not use total count alone to decide progress.
- Pass first-round outcomes to round two. For persistently invalid slots, request a fresh compatible dish and include rejected choices as exclusions. For newly affected slots, apply targeted corrections. Keep valid slots fixed except for necessary dependency changes.
- Log round, batch, slot, rule, match type and outcome counts. Use calendar slot IDs and safe reason codes. Keep titles, ingredients, household data and raw provider output out of logs. Distinguish exhausted validation from an expired shopping cutoff.
- After two rounds, fail closed with remaining issues. Preserve spending records and prior published artifacts. Keep refusals, cap exhaustion and provider errors outside the semantic retry loop.

## 5. Verify and roll out

Add lifecycle tests in `tests/planner/integration/lifecycle.test.mjs` using temporary storage, mocked model responses and production validation. Exercise menu prevention separately from conflicts discoverable only after recipes exist.

| Scenario | Required result |
| --- | --- |
| Menu repeats a recent title or another dinner | One bounded retry corrects it, or planning stops before component generation. |
| Synthetic January 4 sequence | Detect all 13 persistent history conflicts after round one and the changed Tuesday lunch error. Round two receives replacement guidance. If the logged final errors recur, report all 15 and block review. |
| Corrected second round | Zero blocking issues, distinct dinners, valid lunches, preserved unrelated allocations and a draft awaiting approval. |
| Budget or provider failure | No extra retries, unmetered calls, reviewable invalid draft or new cart. |
| Existing approval or replacement path | Revalidation still rejects invalid alternatives and stale drafts. |

Run the offline checks with Node 22 and the repository's Playwright Chromium installation.

```sh
npm run typecheck
node --test tests/*.test.mjs
node --import tsx --test tests/planner/*/*.test.mjs
```

After merge, use `regenerate` for a previously attempted week that is still eligible. Inspect the first live run for menu retries, unresolved slots, new errors and spend. Confirm review eligibility before approval. A successful mocked run demonstrates control flow only. Live generation quality still needs verification.
