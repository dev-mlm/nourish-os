# 03 · Independent validation and accounting

Read overview and phase 00. Own src/meal-planner/validation/** and tests/planner/validation/**. Implement pure validation and projection against frozen fixtures.

- Check complete and unique scheduled slots, snack counts, servings, meal and snack calories per person within configured tolerance, equipment, active and total time, required steps, and unique dinners. Enforce history cooldown with favorite exemption. Permit intentional breakfast and snack repetition within a week.
- Check explicit exclusions, aliases, compound ingredient uncertainty and contradictions between steps and ingredients. Flag unresolved restriction risks for correction or review. Never claim allergen certification. Lunch must be premade or assembly-only with microwave reheating only when enabled and available. Reject hidden cooking and unconfigured prep sessions.
- Account for raw quantities once at the producer. Check cooked yields, reserved portions, compatible units, consumer totals, chronological ordering, missing producers and cycles. Allow carryover only to the following local calendar day, even across DST. Reject skipped-day carryover. Distinguish purchased raw ingredients shared across meals from cooked reuse.
- Project purchase lines and assumed staples separately with provenance. Exclude prepared references. Avoid unsupported conversions and premature retail rounding. Report freshness, food waste and budget concerns using available evidence.
- Independently recompute nutrition from available ingredient evidence and yields where supported. Mark missing coverage and model estimates. Do not invent nutrient or price data. Separate hard failures from advisory estimates and return targeted repair paths.

Test exact tolerance boundaries, different household sizes, missing evidence, duplicate dinner favorites, disabled reheating, incompatible units, over-allocation, DST, unavailable equipment and excluded ingredients. Prove the chicken fixture counts the raw amount once.
