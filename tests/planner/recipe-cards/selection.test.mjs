import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadApprovedWeek } from "../../../src/recipe-cards/index.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { digest } from "../../../src/meal-planner/contracts/index.ts";
import { transition } from "../../../src/meal-planner/review/index.ts";
import { selectApprovedWeek } from "../../../src/recipe-cards/selection.ts";
import { approve, memory, plan, review, week } from "../fixtures/index.mjs";

function approved(candidate = plan) {
  return transition(
    { ...review, plan: candidate },
    { ...approve, digest: digest(candidate) },
    new Date(week.trigger),
  );
}

function select(row, completed = []) {
  return selectApprovedWeek(
    { version: 1, reviews: [row], memory, completed },
    week.start,
  );
}

test("schedule order preserves repeated recipes and isolates the snapshot", () => {
  const candidate = structuredClone(plan);
  candidate.meals[1].recipe = candidate.meals[0].recipe;
  candidate.meals.reverse();
  const snapshot = select(approved(candidate));
  assert.deepEqual(snapshot.cards.map((c) => c.slot), week.slots);
  assert.deepEqual(snapshot.cards[0].recipe, snapshot.cards[1].recipe);
  assert.equal(snapshot.digest, digest(candidate));
  assert.notEqual(snapshot.cards[0].recipe, candidate.meals.at(-1).recipe);
});

test("publication requires matching records and never replaces approval", () => {
  const record = { start: week.start, digest: digest(plan), cartId: "cart" };
  const row = { ...approved(), published: true };
  assert.deepEqual(select(row, [record]), select(approved()));
  assert.throws(() => select(row), /publication/);
  assert.throws(() => select(row, [{ ...record, digest: "wrong" }]), /publication/);
  assert.throws(() => select({ ...review, published: true }, [record]), /approval/);
});

test("rejects missing, ambiguous or untrusted inputs", () => {
  for (const raw of [approve, plan, true, { plan, status: "approved" }])
    assert.throws(() => selectApprovedWeek(raw, week.start));
  for (const reviews of [[], [review, approved()]])
    assert.throws(() => selectApprovedWeek(
      { version: 1, memory, reviews, completed: [] }, week.start,
    ), /one review/);
});

test("rejects drafts, stale decisions and unresolved changes", () => {
  const veto = {
    ...approve, type: "veto", eventId: "v",
    slotId: plan.meals[0].slotId, reason: "Change meal",
  };
  for (const patch of [
    review,
    { events: [] },
    { events: [approve, approve] },
    { events: [{ ...approve, eventId: "different" }] },
    { events: [approve, veto] },
    { veto },
    { options: [{ id: "other", impact: "Change", meals: plan.meals }] },
    { plan: { ...plan, revision: 2 } },
    { plan: { ...plan, meals: [...plan.meals].reverse() } },
  ]) assert.throws(() => select({ ...approved(), ...patch }), /approval/);
  for (const patch of [{ planId: "other" }, { revision: 2 }]) {
    const approval = { ...approve, ...patch };
    assert.throws(() => select({ ...review, approval, events: [approval] }), /approval/);
  }
});

test("requires a one-to-one slot mapping even with a matching digest", () => {
  const { meals } = plan;
  const slots = [...week.slots, week.slots[0]];
  for (const patch of [
    { meals: meals.slice(1) },
    { meals: [...meals, meals[0]] },
    { meals: [...meals, { ...meals[0], slotId: "extra" }] },
    { week: { ...week, slots } },
  ]) assert.throws(() => select(approved({ ...plan, ...patch })), /slot|Unscheduled/);
});

test("only the remote default branch can authorize a snapshot", (t) => {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "planner-cards-"));
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });
  const git = (...args) => execFileSync("git", args, { cwd: dir });
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", dir);
  process.chdir(dir);
  mkdirSync("data/meal-planner", { recursive: true });
  function save(row) {
    writeFileSync("data/meal-planner/state.json", JSON.stringify({
      version: 1, reviews: [row], memory, completed: [],
    }));
  }
  function commit() {
    git("add", "data");
    git("-c", "user.name=test", "-c", "user.email=test@example.org",
      "commit", "--no-gpg-sign", "-qm", "checkpoint");
  }
  save(review);
  commit();
  save(approved());
  assert.throws(() => loadApprovedWeek(week.start), /approval/);
  commit();
  save(review);
  assert.deepEqual(loadApprovedWeek(week.start), select(approved()));
});
