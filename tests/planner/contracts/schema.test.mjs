import test from "node:test";
import assert from "node:assert/strict";
import {
  Plan,
  Review,
  Event,
  Config,
  digest,
} from "../../../src/meal-planner/contracts/index.ts";
import {
  plan,
  review,
  approve,
  skipped,
  fake,
  budgetFailure,
} from "../fixtures/index.mjs";
test("v1 strict bindings and fake budget", async () => {
  Review.parse(review);
  Event.parse(approve);
  Config.parse(skipped);
  assert.equal(digest(Plan.parse(plan)), approve.digest);
  assert.throws(() => Plan.parse({ ...plan, approved: true }));
  assert.throws(() => Event.parse({ ...approve, revision: 0 }));
  await assert.rejects(
    fake([budgetFailure]).model().call({ schema: Plan }),
    /cap/,
  );
});
