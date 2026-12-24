# 00 · Freeze shared contracts

Lead only. Read the overview. Own src/meal-planner/contracts/**, tests/planner/contracts/**, tests/planner/fixtures/**, package.json, package-lock.json and tsconfig.json. Only the lead edits these plans. Inspect src/schema.ts, src/run-brain.ts, both existing workflows, selection and publication scripts, and tests. Establish baseline checks. Confirm what Muse can read and dispatch. Avoid reading secrets.

## Deliver before fan-out

Create strict versioned Zod schemas, inferred types, public exports and injectable interfaces with exact signatures, errors and examples. Keep grocery compatibility adapters independent of mutable worker files. Freeze the following operations and provide fakes for every boundary.

| Owner | Operations |
|---|---|
| policy | parseConfig, resolveWeek, isDue |
| generation | generateMenu, planComponents, generateRecipes, proposeReplacements, repair |
| validation | validatePlan, projectRequirements |
| memory | buildContext, reduceFeedback, similarityKey |
| review | parseEvent, transition, buildMuseView |
| grocery | prepareGroceryInput, buildCart |
| lead | clock, persistence, metered model client, orchestration and publishing |

Specify the following data conventions.

- Local week start as YYYY-MM-DD, IANA zone, UTC event timestamps, stable plan, slot, recipe and component IDs, immutable recipe versions, monotonic draft revisions, content digest, event IDs and approval binding. Include config snapshot identity. Separate scheduled dates from generation timestamps.
- Household config, resolved daily slots, constraints, history summaries, favorites, ratings, substitutions, waste, validated alternatives, review events and results, typed issues with paths, severity and repair scope.
- Recipe yield, people served, per-person nutrition estimates and provenance, time, equipment, cuisine, numbered steps, preparation, storage and assembly. Distinguish household purchase amounts from display measures. Model raw inputs, cooked yields, reserved amounts and consumers with compatible units. Preserve source recipe links.
- Discriminated PURCHASE, PANTRY and PREPARED lines. Reuse existing retail unit vocabulary. Separate human measurements from canonical quantities. Specify rounding and unknown conversions. Define pantry output compatible with existing Muse consumers, using a sidecar if needed.
- Define metered calls with request ID, purpose, bounded tokens, pricing input, usage result, failure state and reservation protocol. Freeze injected nutrition and price evidence formats, including unknown values.

## Gate

Provide synthetic fixtures for a full week, next-day reuse, skipped day, duplicate purchase, stale approval, favorites, approved cart, missing feedback and budget failure. Include valid and invalid examples and a minimal fake Muse sequence. Run schema tests and typecheck. Send all workers the same contract version, paths and test command. No worker starts against an unsettled interface.
