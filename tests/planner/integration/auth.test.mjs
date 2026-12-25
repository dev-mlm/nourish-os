import assert from "node:assert/strict";
import test from "node:test";
import { authorize } from "../../../src/meal-planner/integration/auth.ts";
import { approve } from "../fixtures/index.mjs";
test("only allowed Muse principal on the default branch may dispatch an event", () => {
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_ACTOR: "muse",
    GITHUB_TRIGGERING_ACTOR: "muse",
    GITHUB_ACTOR_ID: "123",
    MUSE_ACTOR_ID: "123",
    GITHUB_REPOSITORY_ID: "1",
    GITHUB_REF: "refs/heads/main",
    PLANNER_ENABLED: "true",
    GITHUB_EVENT_NAME: "repository_dispatch",
  };
  const body = {
    repository: { id: 1, default_branch: "main" },
    sender: { id: 123, login: "muse" },
    action: "muse-meal-planner",
    client_payload: { event: approve },
  };
  assert.deepEqual(authorize(env, body).payload, approve);
  assert.equal(authorize(env, body).diagnostics, false);
  assert.equal(
    authorize({ ...env, PLANNER_MUSE_DIAGNOSTICS: "true" }, body).diagnostics,
    true,
  );
  assert.equal(
    authorize({ ...env, PLANNER_MUSE_DIAGNOSTICS: "1" }, body).diagnostics,
    false,
  );
  for (const patch of [
    { MUSE_ACTOR_ID: "" },
    { GITHUB_REF: "refs/heads/dev" },
    { PLANNER_ENABLED: "false" },
    { GITHUB_TRIGGERING_ACTOR: "other" },
  ])
    assert.throws(() => authorize({ ...env, ...patch }, body));
  assert.throws(() =>
    authorize(env, {
      ...body,
      client_payload: { event: approve, path: "/bad" },
    }),
  );
  const schedule = {
    ...env,
    GITHUB_EVENT_NAME: "schedule",
    DEFAULT_BRANCH: "main",
  };
  for (const flag of [undefined, "false", "1"]) {
    assert.throws(
      () => authorize({ ...schedule, PLANNER_AUTO_ENABLED: flag }, {}),
      /Unauthorized schedule/,
    );
    const manual = {
      ...env,
      GITHUB_EVENT_NAME: "workflow_dispatch",
      PLANNER_AUTO_ENABLED: flag,
    };
    const dispatch = (diagnostics) =>
      authorize(manual, {
        ...body,
        inputs: { operation: "regenerate", diagnostics },
      });
    assert.equal(dispatch("true").diagnostics, true);
    assert.equal(dispatch("false").diagnostics, false);
    assert.equal(dispatch(undefined).diagnostics, false);
    assert.throws(() => dispatch("yes"));
    assert.equal(
      authorize(manual, { ...body, inputs: { operation: "run-now" } }).action,
      "run-now",
    );
    assert.equal(
      authorize({ ...env, PLANNER_AUTO_ENABLED: flag }, body).action,
      "event",
    );
    assert.throws(() =>
      authorize(
        { ...manual, PLANNER_ENABLED: "false" },
        { ...body, inputs: { operation: "run-now" } },
      ),
    );
  }
  assert.equal(
    authorize({ ...schedule, PLANNER_AUTO_ENABLED: "true" }, {}).action,
    "tick",
  );
});
