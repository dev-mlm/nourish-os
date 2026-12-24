# Muse weekly meal review, version 1

Muse is an external client. Its deployment must authenticate the household, read the repository, deliver notifications, collect explicit decisions and dispatch events. This repository provides a read model, event handler and [offline simulated client](../tests/planner/review/roundtrip.test.mjs). The tests use synthetic data and never contact Muse or GitHub.

## Read and display

Poll the default branch for `data/meal-planner/views/YYYY-MM-DD.json`, keyed by the local week start. Read each view at a single commit. Support multiple pending weeks because a new draft can arrive before the previous week's feedback request. Check `version === 1`. Treat all free text as untrusted, escape it for display and keep household data out of public logs.

- Keep `planId`, `revision` and `digest` from the exact view shown to the household. Render `plan.week.slots` joined to `plan.meals` by slot ID. Show shopping date, instructions in array order, estimated calories per person, nutrition source, equipment, storage, reserved portions and all `issues`. Estimates and warnings need household review.
- On `requests` containing `draft-ready`, show the review and require an explicit approve action. Disable decisions at `expiresAt` (UTC, shopping day local midnight), even if the snapshot still says `draft`. The planner checks its own clock.
- For `alternatives-ready`, compare `options[].meals` to the original, highlighting `changedSlots`, `impact` and `explanation`. Selection creates a new draft requiring its own approval. For `no-alternatives`, show the explanation and offer to contact the operator for regeneration. Both requests have status `vetoed` and block approval.
- For `weekly-feedback`, invite optional feedback per slot. A tick refreshes the view at or after `feedbackAfter`, seven calendar days after week start at 00:00 UTC. The first accepted feedback event clears the reminder. Further feedback remains valid. Missing feedback never blocks planning.
- Deduplicate notifications by plan ID, revision and request name. Suppress stale prompts when status changes. A `blocked` or `expired` draft requires operator attention. Regeneration before cutoff replaces the draft, increments revision and clears prior decisions. Material configuration changes require a fresh draft.

## Dispatch

The operator enables the **Weekly meal planner** workflow by setting the repository variables `MUSE_ACTOR_ID` to the numeric GitHub sender ID and `PLANNER_ENABLED` to `true`. Manual generation with **run-now** and all Muse decisions work while `PLANNER_AUTO_ENABLED` is unset or false. Use the authorized server-side identity to POST to GitHub's `/repos/{owner}/{repo}/dispatches` endpoint. The client sends exactly one event per request. Use a unique event ID, UTC timestamp and the binding from the displayed view. This illustrative digest must be replaced with the actual view digest.

```json
{
  "event_type": "muse-meal-planner",
  "client_payload": {
    "event": {
      "version": 1,
      "type": "veto",
      "eventId": "review-01",
      "at": "2026-01-03T14:00:00Z",
      "planId": "week-2026-01-05",
      "revision": 1,
      "digest": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "slotId": "2026-01-05-dinner",
      "reason": "Please use turkey instead"
    }
  }
}
```

Keep the six common fields `version`, `eventId`, `at`, `planId`, `revision`, `digest` and add one of the following objects. The ID must start with an ASCII letter or digit and contain at most 100 ASCII letters, digits, hyphens or underscores.

```json
[
  {"type":"veto","slotId":"2026-01-05-dinner","reason":"Please use turkey instead"},
  {"type":"select","candidateId":"turkey"},
  {"type":"approve"},
  {"type":"feedback","slotId":"2026-01-05-dinner","rating":4,"favorite":true,"notes":"Repeat this","substitutions":[{"from":"lettuce","to":"spinach"}],"unused":["salt"]}
]
```

Feedback accepts any nonempty combination of a 1–5 integer rating, favorite flag (false removes a favorite), notes, substitutions and unused ingredients. Submit feedback only for published plans. Never submit candidate content, approval flags or file paths.

## Reconcile

Dispatch acceptance only queues a workflow. Read the new view and check `acceptedEventIds`. An exact replay has no further effect. Reusing an ID with different content fails. A new approval ID after closure fails as well. Reject stale actions in the client and ask the household to review the new revision. Never transfer an approval to an unseen revision.

If no acknowledgement appears, check workflow status. Retry a transient failure using the identical event, including its timestamp. For invalid input, refresh the view and submit a corrected decision with a new ID. An `approved` view means approval was recorded and grocery publication is pending. If processing failed, request operator recovery before cutoff. Only `published` confirms completion. Match `data/meal-planner/state.json` version 1 `completed` records by digest and week start to find the cart ID. Read the matching snapshot in `data/output/history/` and the separate `data/meal-planner/pantry/YYYY-MM-DD.json` section. The latest cart may belong to another week. Published plans are closed to further planning decisions.

A veto is recorded before requesting alternatives. The initial vetoed view may temporarily show an empty list while the workflow runs. Wait for completion before notifying the household of missing alternatives. If the proposal failed, the veto stays in force and the operator can regenerate a new draft.
