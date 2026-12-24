# 07 · Integration and release gate

Lead only. Own src/meal-planner/integration/**, scripts/**, .github/workflows/**, README.md, tests/planner/integration/** and legacy workflow tests. Retain phase 00 ownership. Coordinate any worker fixes with a single active owner per path.

## Wire the system

1. Compose the six modules. Document config setup, state locations, schema migration, rollback and privacy. Keep drafts, feedback, favorites, spend and review state under data/meal-planner/ outside the watched input tree. Never commit secrets. Use synthetic data for demonstrations.
2. Implement scheduled due checks and manual dry-run, regeneration and recovery. Honor configured local time and DST with a bounded catch-up policy. Avoid duplicate drafts on repeated ticks. Expose review and week-end feedback requests to Muse independently. Do not require feedback.
3. Meter every automated OpenAI call including options, repairs, grocery processing and retries. Use verified model pricing, conservative maximum cost reservations, durable per-week usage and concurrency protection. Account for ambiguous failures. Stop before overspend or unknown pricing. Document the spend window and grocery budget separately. Bound retries and preserve the last successful outputs.
4. Validate Muse dispatch origin, permissions, branch, payload and current revision before mutation. Use minimal permissions and safe input handling. Re-read current state before writes. Serialize competing updates and use idempotency records. Reject stale approval after regeneration, veto or material config changes.
5. Only after explicit approval, stage the exact approved plan and invoke grocery processing explicitly for that week. Do not rely on a bot push triggering another workflow. Protect push, manual and retry paths from duplicate processing or approval bypass. Account for existing new-branch selection of historical files. Preserve ordinary manual plans. Publish consistent plan, cart, matching history, preference updates and completion record together. On conflict recheck approval and current preferences. Avoid paying twice for identical completed work.
6. Document Muse setup with the review agent's examples. Keep live activation operator-controlled. Explain unresolved external dependencies, estimated nutrition and budget limits, and how to recover after partial failure.

## Release evidence

Run npm run typecheck, npm run build, node --test tests/*.test.mjs and node --import tsx --test tests/planner/*/*.test.mjs. Ensure CI discovers nested tests. Validate workflow syntax and exercise scripts in disposable repositories. Inspect git status and diffs for unrelated edits.

Demonstrate one offline lifecycle with a fake clock and fake clients. Saturday 04:00 Denver produces one draft for Monday after Sunday shopping. No feedback still generates. No approval leaves cart untouched. Veto changes a dinner and its dependent lunch. Stale approval fails. Current approval publishes one plan and cart with pantry separation. Duplicate dispatch and push produce no second cart. A later review affects future context.

Also prove DST, shopping overrides, hard constraint failure, missing model credentials, cap exhaustion, concurrent updates, failed publication recovery and legacy manual processing. Record commands and outcomes, explicitly separating simulated from live verification. No actual purchases, remote writes or notification delivery.
