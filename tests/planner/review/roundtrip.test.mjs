import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMuseView,
  parseEvent,
  transition,
} from "../../../src/meal-planner/review/index.ts";
import { review, approve, plan, week } from "../fixtures/index.mjs";

const now = new Date(week.trigger);
const slotId = plan.meals[0].slotId;
const veto = {
  ...approve,
  eventId: "v",
  type: "veto",
  slotId,
  reason: "Prefer turkey",
};
const select = {
  ...approve,
  eventId: "s",
  type: "select",
  candidateId: "turkey",
};
const meals = JSON.parse(
  JSON.stringify(plan.meals).replaceAll("chicken", "turkey"),
);
for (const { recipe } of meals.slice(0, 2)) recipe.version++;
const choices = {
  options: [{ id: "turkey", impact: "Reuse turkey tomorrow", meals }],
  explanation: "Only one fits",
};
const validated = { plan: { ...plan, meals, revision: 2 }, issues: [] };

function dispatch(view, eventId, action) {
  const { version, planId, revision, digest } = view;
  const request = {
    event_type: "muse-meal-planner",
    client_payload: {
      event: {
        version,
        eventId,
        at: now.toISOString(),
        planId,
        revision,
        digest,
        ...action,
      },
    },
  };
  return parseEvent(JSON.parse(JSON.stringify(request)).client_payload.event);
}

test("Muse reads revisions, vetoes, compares, selects and approves without automatic publication", () => {
  let view = buildMuseView(review, now);
  assert.deepEqual(view.requests, ["draft-ready"]);
  const pending = transition(
    review,
    dispatch(view, "v", { type: "veto", slotId, reason: "Prefer turkey" }),
    now,
    choices,
  );
  assert.equal(review.veto, null);
  view = buildMuseView(pending, now);
  assert.deepEqual(view.requests, ["alternatives-ready"]);
  assert.deepEqual(
    view.options[0].changedSlots,
    plan.meals.slice(0, 2).map((m) => m.slotId),
  );
  assert.throws(() => transition(pending, approve, now), /veto/);
  const next = transition(
    pending,
    dispatch(view, "s", { type: "select", candidateId: view.options[0].id }),
    now,
    validated,
  );
  assert.equal(next.approval, null);
  assert.equal(next.options.length, 0);
  assert.throws(() => transition(next, approve, now), /Stale/);
  assert.deepEqual(transition(next, select, now), next);
  view = buildMuseView(next, now);
  const accepted = dispatch(view, "approve2", { type: "approve" });
  const approved = transition(next, accepted, now);
  assert.equal(approved.published, false);
  assert.deepEqual(transition(approved, accepted, now), approved);
  assert.throws(
    () => transition(approved, { ...accepted, eventId: "again" }, now),
    /closed/,
  );
  assert.throws(
    () =>
      transition(
        approved,
        { ...accepted, type: "veto", slotId, reason: "changed" },
        now,
      ),
    /Conflicting/,
  );
});

test("expiry, missing options, invalid IDs and changed candidates fail closed", () => {
  assert.throws(() => parseEvent({ ...approve, approved: true }));
  assert.throws(() => parseEvent({ ...approve, eventId: "../foo" }));
  assert.throws(
    () => transition(review, { ...approve, digest: "0".repeat(64) }, now),
    /mismatched/,
  );
  assert.throws(
    () => transition(review, { ...veto, slotId: "unknown" }, now),
    /slot/,
  );
  assert.throws(
    () => transition(review, approve, new Date(review.expiresAt)),
    /expired/,
  );
  assert.throws(() => transition(review, select, now, validated), /pending/);
  const none = transition(review, veto, now, {
    options: [],
    explanation: "No feasible option",
  });
  assert.deepEqual(buildMuseView(none, now).requests, ["no-alternatives"]);
  assert.throws(() => transition(none, approve, now), /veto/);
  const pending = transition(review, veto, now, choices);
  assert.throws(
    () =>
      transition(
        pending,
        { ...select, candidateId: "unknown" },
        now,
        validated,
      ),
    /candidate/,
  );
  assert.throws(() => transition(pending, select, now), /validated/);
  assert.throws(
    () =>
      transition(pending, select, now, {
        ...validated,
        issues: [{ severity: "error" }],
      }),
    /validated/,
  );
  assert.throws(
    () => transition(pending, select, now, { plan, issues: [] }),
    /mismatch/,
  );
  const swapped = structuredClone(choices);
  swapped.options[0].meals[2].recipe.title = "Other";
  assert.throws(() => transition(review, veto, now, swapped), /slots/);
});

test("end of week feedback is optional, remains open and cannot approve", () => {
  const late = new Date("2026-01-12T00:00:00Z");
  const published = { ...transition(review, approve, now), published: true };
  assert.deepEqual(buildMuseView(published, now).requests, []);
  const view = buildMuseView(published, late);
  assert.deepEqual(view.requests, ["weekly-feedback"]);
  assert.throws(() => transition(published, veto, late), /closed/);
  const event = dispatch(view, "rating", {
    type: "feedback",
    slotId,
    rating: 4,
    favorite: true,
    substitutions: [{ from: "chicken", to: "turkey" }],
    unused: ["salt"],
    notes: "Repeat",
  });
  assert.throws(() => transition(review, event, now), /published/);
  const updated = transition(published, event, late);
  assert.deepEqual(updated.approval, approve);
  assert.deepEqual(buildMuseView(updated, late).requests, []);
  assert.deepEqual(transition(updated, event, late), updated);
});
