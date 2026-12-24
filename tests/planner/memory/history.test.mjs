import test from "node:test";
import assert from "node:assert/strict";
import {
  buildContext,
  reduceFeedback,
  similarityKey,
} from "../../../src/meal-planner/memory/index.ts";
import { digest } from "../../../src/meal-planner/contracts/index.ts";
import { config, plan, memory, approve } from "../fixtures/index.mjs";
const { recipe, slotId } = plan.meals[0];
const feedback = {
  ...approve,
  type: "feedback",
  slotId,
  at: "2026-01-11T21:00:00Z",
  favorite: true,
  rating: 5,
};
const next = "2026-01-12";

test("window is calendar-based even with missing weeks and superseded revisions", () => {
  const revised = structuredClone(plan);
  revised.revision = 2;
  revised.meals[0].recipe.title = "Revised";
  const past = buildContext(
    { ...config, historyWeeks: 4 },
    "2026-02-02",
    [revised, plan],
    memory,
  );
  assert.equal(past.history.length, plan.meals.length);
  assert.equal(past.history[0].title, "Revised");
  assert.deepEqual(past.signals, []);
  for (const start of ["2025-12-29", plan.week.start, "2026-02-23"])
    assert.deepEqual(buildContext(config, start, [plan], memory).history, []);
  assert.equal(
    buildContext(config, "2026-02-16", [plan], memory).history.length,
    plan.meals.length,
  );
  assert.equal(
    buildContext({ ...config, historyWeeks: 4 }, "2026-02-09", [plan], memory)
      .history.length,
    0,
  );
});

test("title, stable ID, portions and pantry do not mask renamed duplicates", () => {
  const renamed = {
    ...recipe,
    id: "new",
    title: "Fancy supper",
    method: "  SAUTÉ!",
    lines: [{ ...recipe.lines[0], name: "Chicken", amount: 5 }],
  };
  assert.equal(similarityKey(recipe), similarityKey(renamed));
  assert.notEqual(
    similarityKey(recipe),
    similarityKey({ ...renamed, cuisine: "Thai" }),
  );
  assert.notEqual(
    similarityKey(recipe),
    similarityKey({ ...renamed, method: "roast" }),
  );
  assert.notEqual(similarityKey(recipe), similarityKey(plan.meals[2].recipe));
});

test("exact favorites outlive history and rule changes without mutating rules", () => {
  const library = reduceFeedback(memory, feedback, plan);
  assert.deepEqual(memory, { favorites: [], feedback: [] });
  const rules = { ...config, allergens: ["chicken"] };
  const future = buildContext(rules, "2027-01-04", [], library);
  assert.deepEqual(future.history, []);
  assert.deepEqual(future.favorites, [recipe]);
  assert.deepEqual(rules.allergens, ["chicken"]);
  const v2 = structuredClone(plan);
  v2.meals[0].recipe.version = 2;
  v2.meals[0].recipe.steps.push("Serve.");
  const updated = reduceFeedback(
    library,
    { ...feedback, eventId: "update", digest: digest(v2) },
    v2,
  );
  assert.deepEqual(updated.favorites, [v2.meals[0].recipe]);
  const removed = reduceFeedback(
    updated,
    { ...feedback, eventId: "remove", favorite: false },
    plan,
  );
  assert.deepEqual(removed.favorites, []);
  assert.equal(removed.feedback.length, 3);
  assert.deepEqual(reduceFeedback(removed, feedback, plan), removed);
});

test("reported observations stay separate from scheduled history and contradictions lower confidence", () => {
  const first = reduceFeedback(memory, feedback, plan);
  const event = {
    ...feedback,
    favorite: undefined,
    eventId: "second",
    at: "2026-01-11T22:00:00Z",
    rating: 1,
    notes: "Too salty",
    substitutions: [{ from: "chicken", to: "beans" }],
    unused: ["rice"],
  };
  const after = reduceFeedback(first, event, plan);
  assert.deepEqual(after.feedback, [feedback, event]);
  const before = buildContext(config, next, [plan], memory);
  const context = buildContext(config, next, [plan], after);
  assert.deepEqual(context.history, before.history);
  assert.deepEqual(before.signals, []);
  for (const text of [
    "Too salty",
    "chicken → beans",
    "rice",
    "mixed",
    "second",
    "count=2",
    "1,5",
  ])
    assert.ok(context.signals[0].includes(text));
  assert.deepEqual(context.favorites, [recipe]);
  assert.deepEqual(
    buildContext(config, next, [{ ...plan, revision: 2 }], after).signals,
    [],
  );
});

test("stale, conflicting and unbound events are rejected and preference summaries stay bounded", () => {
  for (const patch of [
    { revision: 2 },
    { slotId: "missing" },
    { digest: "0".repeat(64) },
  ])
    assert.throws(() =>
      reduceFeedback(memory, { ...feedback, ...patch }, plan),
    );
  const saved = reduceFeedback(memory, feedback, plan);
  assert.throws(() => reduceFeedback(saved, { ...feedback, rating: 1 }, plan));
  const long = reduceFeedback(
    memory,
    { ...feedback, notes: "a".repeat(1000), unused: Array(100).fill("x") },
    plan,
  );
  assert.ok(buildContext(config, next, [plan], long).signals[0].length <= 1000);
  assert.equal(long.feedback[0].notes.length, 1000);
});
