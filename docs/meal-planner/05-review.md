# 05 · Muse review and approval

Read overview and phase 00. Own src/meal-planner/review/**, tests/planner/review/** and docs/muse-meal-planner.md. Build a pure state machine, event parser and Muse-facing views. The lead handles transport, authorization and persistence.

- Document versioned Git read paths, repository dispatch event names, client payload examples, response/status lookup, error handling and replay semantics. Include draft-ready and end-of-week feedback requests for Muse to deliver. Expose recipes, schedule, estimates, unresolved warnings and replacement comparisons.
- Require explicit household approval through Muse bound to exact plan ID, revision and digest. No timeout approval. No review or pending veto may publish. Reject stale, malformed or conflicting events. Deduplicate event IDs, including repeated approval. Define expiry, regeneration and already-published behavior.
- Veto a specific slot, request alternatives and accept a household selection by candidate ID. Bind options to the reviewed revision. Require validated replacement and dependent changes before exposing a new revision. Invalidate prior approval and stale options. Handle no feasible alternative.
- Accept household reviews, ratings, favorites, substitutions and unused ingredients independently of approval. Missing weekly feedback must never block generation. Keep untrusted event content out of commands, file paths and privileged fields.

Test the event sequence from draft to veto, replacement, stale approval rejection and successful approval. Also cover duplicate/out-of-order events, forged IDs, missed feedback, expiry and no automatic grocery action. Supply a simulated Muse round trip and document which actions require external Muse changes.
