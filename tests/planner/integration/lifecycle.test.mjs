import { selectApprovedWeek } from "../../../src/recipe-cards/selection.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withDiagnostics } from "../../../src/meal-planner/trace.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  config,
  week,
  plan,
  fake,
  bodies,
  coordination,
  drafts,
} from "../fixtures/index.mjs";
import { run, root } from "../../../src/meal-planner/integration/index.ts";
import { ports } from "../../../src/meal-planner/integration/ports.ts";
import { meter } from "../../../src/meal-planner/integration/meter.ts";

const latest = "data/output/latest_cart.json",
  state = root + "state.json",
  path = "data/meal-plans/" + week.start + ".json";
const view = root + "views/" + week.start + ".json";
const menu = plan.meals.map(({ slotId, recipe }) => ({
  slotId,
  title: recipe.title,
  description: recipe.method,
  favoriteId: null,
}));
function household(settings = config) {
  const files = {
    [root + "config.json"]: settings,
    [latest]: { cartId: "old" },
  };
  const rt = fake([], files);
  const changes = JSON.parse(
    JSON.stringify(plan.meals.slice(0, 2)).replaceAll("chicken", "turkey"),
  );
  const outputs = {
    menu: { menu },
    components: { coordination },
    recipes: { meals: structuredClone(drafts(plan.meals)) },
    repair: { meals: drafts([plan.meals[0]]) },
    options: {
      options: [
        { id: "turkey", impact: "Same quantities", meals: bodies(changes) },
      ],
      explanation: "Only one available",
    },
  };
  const calls = [];
  rt.model = (start, cap) =>
    meter(rt, start, cap, async (req) => {
      calls.push(req);
      return { value: outputs[req.purpose], input: 150, output: 100 };
    });
  const act = (action, event) => run(rt, ports, action, event);
  const muse = (eventId, type, extra = {}) => {
    const { revision, digest, planId } = files[view];
    return {
      version: 1,
      at: rt.now().toISOString(),
      eventId,
      type,
      revision,
      digest,
      planId,
      ...extra,
    };
  };
  return { rt, files, calls, act, muse, outputs };
}
test("Denver Saturday through Muse veto, approval, atomic recovery and household feedback", async () => {
  const { rt, files, calls, act, muse } = household();
  const signals = [];
  rt.approvalSaved = (identity) => {
    assert.equal(files[state].reviews[0].approval.digest, identity.digest);
    signals.push(identity);
  };
  assert.deepEqual((await act("dry-run")).week, week);
  assert.equal(await act("tick"), "draft");
  assert.equal(await act("tick"), "idle");
  const approve = muse("a", "approve");
  assert.deepEqual(
    calls.map((r) => r.purpose),
    ["menu", "components", "recipes"],
  );
  const slotId = menu[0].slotId;
  await act("event", muse("v", "veto", { slotId, reason: "Try turkey" }));
  assert.equal(files[view].options.length, 1);
  await assert.rejects(act("event", approve), /veto/);
  await act("event", muse("s", "select", { candidateId: "turkey" }));
  assert.equal(files[view].revision, 2);
  assert.throws(() => selectApprovedWeek(files[state], week.start), /approval/);
  for (const meal of files[view].plan.meals.slice(0, 2))
    assert.match(meal.recipe.title, /turkey/);
  await assert.rejects(act("event", approve), /Stale/);
  assert.equal(files[path], undefined);
  assert.equal(files[latest].cartId, "old");
  const publish = rt.publish;
  rt.publish = (next) => {
    if (next[latest]) throw Error("race");
    publish(next);
  };
  assert.deepEqual(signals, []);
  const current = muse("ok", "approve");
  await assert.rejects(act("event", current), /race/);
  assert.equal(files[path], undefined);
  assert.equal(files[latest].cartId, "old");
  assert.deepEqual(files[state].reviews[0].approval, current);
  const snapshot = selectApprovedWeek(files[state], week.start);
  assert.equal(snapshot.digest, current.digest);
  assert.deepEqual(signals, [{
    start: week.start, planId: current.planId, revision: 2, digest: current.digest,
  }]);
  rt.publish = publish;
  assert.equal(await act("recover"), "published");
  assert.deepEqual(selectApprovedWeek(files[state], week.start), snapshot);
  assert.equal(await act("event", current), "duplicate");
  assert.equal(await act("recover"), "idle");
  assert.equal(signals.length, 1);
  assert.equal(files[state].completed.length, 1);
  assert.deepEqual(files[path], files[view].plan);
  const history = Object.keys(files).filter((k) =>
    k.startsWith("data/output/history/"),
  );
  assert.equal(history.length, 1);
  assert.deepEqual(files[history[0]], files[latest]);
  const items = [...files[latest].normalItems, ...files[latest].specialtyItems];
  assert.equal(
    items.filter((i) => i.name.toLowerCase() === "turkey").length,
    1,
  );
  assert.ok(!items.some((i) => i.name === "salt"));
  assert.equal(
    files[root + "pantry/" + week.start + ".json"]["Assumed Pantry Staples"]
      .length,
    7,
  );
  rt.now = () => new Date("2026-01-12T01:00Z");
  await act("tick");
  assert.ok(files[view].requests.includes("weekly-feedback"));
  await act(
    "event",
    muse("f", "feedback", { slotId, rating: 5, favorite: true }),
  );
  const ctx = ports.buildContext(
    config,
    "2026-01-19",
    [files[path]],
    files[state].memory,
  );
  assert.equal(ctx.favorites[0].title, "turkey skillet");
  assert.ok(ctx.signals.length);
});
test("changed settings invalidate approval, regeneration increments revision", async () => {
  const { files, act, muse } = household();
  await act("tick");
  const approve = muse("a", "approve");
  files[root + "config.json"] = { ...config, goals: ["variety"] };
  await assert.rejects(act("event", approve), /Config changed/);
  await act("regenerate");
  assert.equal(files[view].revision, 2);
  await assert.rejects(act("event", approve), /Stale/);
});
test("cap, hard constraints and manual collisions fail closed", async () => {
  for (const patch of [{ apiUSD: 0 }, { dislikes: ["chicken"] }, {}]) {
    const { files, act, calls } = household({ ...config, ...patch });
    if (!Object.keys(patch).length) files[path] = { manual: true };
    await assert.rejects(act("tick"));
    assert.equal(files[latest].cartId, "old");
    assert.equal(files[state], undefined);
    assert.ok(calls.length <= 5);
  }
});
test("a paid failure does not retry on the next scheduled tick", async () => {
  const { rt, files, act } = household();
  let calls = 0;
  rt.model = (start, cap) =>
    meter(rt, start, cap, async () => {
      calls++;
      throw Error("ambiguous");
    });
  await assert.rejects(act("tick"), /ambiguous/);
  assert.equal(await act("tick"), "idle");
  assert.equal(calls, 1);
  assert.equal(files[state], undefined);
});

test("a veto survives failed options and blocks approval without another charge", async () => {
  const { rt, act, muse, files } = household();
  await act("tick");
  const approve = muse("a", "approve");
  const veto = muse("v", "veto", {
    slotId: menu[0].slotId,
    reason: "Change dinner",
  });
  rt.model = () => {
    throw Error("unavailable");
  };
  await assert.rejects(act("event", veto), /unavailable/);
  assert.equal(files[view].status, "vetoed");
  assert.equal(await act("event", veto), "duplicate");
  await assert.rejects(act("event", approve), /veto/);
  assert.equal(files[latest].cartId, "old");
});

test("run-now before the weekly trigger creates one real review and waits for Muse", async () => {
  const { rt, files, act, muse, calls } = household();
  rt.now = () => new Date("2026-01-01T18:00Z");
  assert.equal(await act("tick"), "idle");
  assert.equal(await act("run-now"), "draft");
  assert.deepEqual(files[view].requests, ["draft-ready"]);
  assert.equal(await act("run-now"), "existing review");
  assert.equal(calls.length, 3);
  assert.equal(files[latest].cartId, "old");
  assert.equal(await act("event", muse("manual", "approve")), "published");
  assert.equal(await act("run-now"), "already published");
  assert.equal(files[state].completed.length, 1);
  assert.equal(calls.length, 3);
});
test("manual planning after shopping cutoff rolls forward during the catch-up window", async () => {
  const { rt, act } = household();
  rt.now = () => new Date("2026-01-04T08:00Z");
  assert.equal((await act("dry-run")).week.start, "2026-01-12");
  assert.equal(await act("tick"), "idle");
});

test("reports validation details before a repair fails and meters both attempts", async (t) => {
  const { files, act, calls } = household({ ...config, dislikes: ["chicken"] });
  const logs = [];
  t.mock.method(console, "warn", (label, payload) =>
    logs.push([label, JSON.parse(payload)]),
  );
  const dir = mkdtempSync(join(tmpdir(), "planner-"));
  t.after(() => rmSync(dir, { recursive: true }));
  await assert.rejects(
    withDiagnostics(dir, "regenerate", () => act("regenerate")),
    /unexpected slot/,
  );
  const raw = readFileSync(join(dir, "planner-diagnostics.json"), "utf8");
  const { events, failure } = JSON.parse(raw);
  assert.match(failure.reason, /unexpected slot/);
  assert.doesNotMatch(raw, /chicken|skillet|prompt|allergens|dislikes/i);
  assert.deepEqual(
    events
      .filter((e) => e.stage === "attempt" && e.purpose === "repair")
      .map((e) => e.attempt),
    [1, 2],
  );
  assert.ok(
    events
      .find((e) => e.stage === "validation")
      .errors.some((i) => i.code === "excluded" && i.slots.includes(0)),
  );
  assert.equal(
    events.filter((e) => e.stage === "complete" && e.inputTokens === 150)
      .length,
    5,
  );
  assert.equal(events.filter((e) => e.stage === "mismatch").length, 2);
  assert.equal(logs[0][1].round, 1);
  assert.ok(
    logs[0][1].issues.some(
      (i) =>
        i.code === "excluded" && i.path && i.slotIds.includes(menu[0].slotId),
    ),
  );
  assert.ok(!JSON.stringify(logs).includes("chicken"));
  assert.deepEqual(
    logs.slice(1).map(([, info]) => info.attempt),
    [1, 2],
  );
  assert.equal(calls.length, 5);
  assert.equal(
    files[root + "spend/" + week.start + ".json"].filter(
      (c) => c.purpose === "repair" && c.status === "complete",
    ).length,
    2,
  );
  assert.equal(files[state], undefined);
});

test("regeneration indexes legacy drafts and retains superseded versions locally", async () => {
  const { files, act, calls } = household();
  await act("tick");
  const previous = files[state].reviews[0];
  const legacy = previous.plan.meals[0].recipe;
  legacy.id = "legacy-chicken";
  legacy.version = 4;
  const removed = previous.plan.meals[2].recipe;
  removed.id = "legacy-other";
  removed.version = 8;
  removed.steps = ["Older instructions."];
  // Simulate the v1 state saved before the fingerprint index existed.
  delete files[state].recipeVersions;
  await act("regenerate");
  const next = files[view].plan;
  assert.equal(next.meals[0].recipe.id, legacy.id);
  assert.equal(next.meals[0].recipe.version, 4);
  assert.notEqual(next.meals[2].recipe.id, removed.id);
  const index = files[state].recipeVersions;
  assert.ok(index.some((r) => r.id === removed.id && r.version === 8));
  assert.equal(index.length, next.meals.length + 1);
  await act("regenerate");
  assert.deepEqual(files[state].recipeVersions, index);
  assert.deepEqual(files[view].plan.meals, next.meals);
  assert.ok(calls.every((c) => !("recipeVersions" in c.input)));
});

test("an approval checkpoint failure cannot signal delivery", async () => {
  const { rt, act, muse } = household();
  await act("tick");
  rt.approvalSaved = () => assert.fail("Uncommitted approval");
  rt.publish = () => { throw Error("Push failed"); };
  await assert.rejects(act("event", muse("a", "approve")), /Push failed/);
});

test("prepared purchase is repaired before review and only dry rice reaches the cart", async () => {
  const { files, outputs, act, calls, muse } = household();
  const meal = outputs.recipes.meals[2];
  meal.recipe.lines.push({
    ...meal.recipe.lines[0], name: "rice", amount: 2, unit: "CAN", display: "2 cans cooked rice",
  });
  const corrected = structuredClone(meal);
  Object.assign(corrected.recipe.lines.at(-1), { amount: 150, unit: "G", display: "150 g dry rice" });
  corrected.recipe.steps.unshift("Cook the rice.");
  outputs.repair.meals = [corrected];
  assert.equal(await act("tick"), "draft");
  const fixes = calls.filter((c) => c.purpose === "repair");
  assert.equal(fixes.length, 1);
  assert.match(fixes[0].input.fixes[0], /cold assembly/);
  assert.deepEqual(files[latest], { cartId: "old" });
  assert.equal(await act("event", muse("ok", "approve")), "published");
  assert.deepEqual(files[latest].normalItems.filter((i) => i.name.includes("rice"))
    .map((i) => [i.name, i.quantity, i.unit]), [["rice", 150, "G"]]);
});

test("two unsuccessful prepared ingredient repairs leave no eligible draft", async () => {
  const { files, outputs, act, calls } = household();
  const meal = outputs.recipes.meals[2];
  meal.recipe.lines[0].display = "4 cups cooked rice";
  outputs.repair.meals = [meal];
  await assert.rejects(act("tick"), /Draft invalid/);
  assert.equal(calls.filter((c) => c.purpose === "repair").length, 2);
  for (const key of [state, view, path]) assert.equal(files[key], undefined);
  assert.ok(!Object.keys(files).some((k) => k.startsWith("data/output/history/")));
  assert.deepEqual(files[latest], { cartId: "old" });
});

test("pending plans with prepared purchases fail revalidation before approval", async () => {
  const { files, act, muse, outputs, rt } = household();
  outputs.recipes.meals[2].recipe.lines[0].display = "cooked salmon";
  const legacy = {
    ...ports,
    validatePlan: (...args) => ports.validatePlan(...args)
      .filter((issue) => issue.code !== "prepared_input"),
  };
  await run(rt, legacy, "tick");
  await assert.rejects(act("event", muse("ok", "approve")), /Plan no longer valid/);
  assert.equal(files[state].reviews[0].approval, null);
  assert.deepEqual(files[latest], { cartId: "old" });
});

test("a replacement with an extra prepared purchase is filtered before selection", async () => {
  const { files, act, muse, outputs } = household();
  await act("tick");
  outputs.options.options[0].meals[1].recipe.lines.push({
    ...plan.meals[2].recipe.lines[0], name: "rice", display: "4 cups cooked rice",
  });
  await act("event", muse("v", "veto", { slotId: menu[0].slotId, reason: "Try turkey" }));
  assert.deepEqual(files[view].options, []);
});

test("unknown favorites stop after two metered attempts with safe diagnostics", async (t) => {
  const { outputs, act, calls, files } = household();
  outputs.menu = structuredClone(outputs.menu);
  outputs.menu.menu[0].favoriteId = "private-forged-id";
  const logs = [];
  t.mock.method(console, "warn", (...args) => logs.push(args));
  const dir = mkdtempSync(join(tmpdir(), "planner-"));
  t.after(() => rmSync(dir, { recursive: true }));
  await assert.rejects(
    withDiagnostics(dir, "run-now", () => act("run-now")),
    /Unknown favorite/,
  );
  assert.deepEqual(calls.map((c) => c.purpose), ["menu", "menu"]);
  const charges = files[root + "spend/" + week.start + ".json"];
  assert.deepEqual(charges.map((c) => c.status), ["complete", "complete"]);
  const raw = readFileSync(join(dir, "planner-diagnostics.json"), "utf8");
  const { events, failure } = JSON.parse(raw);
  assert.equal(failure.reason, "Unknown favorite");
  assert.deepEqual(
    events.filter((e) => e.stage === "mismatch").map((e) => e.unknownFavoriteSlots),
    [[menu[0].slotId], [menu[0].slotId]],
  );
  assert.doesNotMatch(raw + JSON.stringify(logs), /private-forged-id/);
  assert.equal(files[state], undefined);
});

test("unresolved menu collisions stop before components with no third attempt", async () => {
  const { outputs, calls, files, act } = household();
  outputs.menu = structuredClone(outputs.menu);
  outputs.menu.menu[2].title = outputs.menu.menu[0].title;
  await assert.rejects(act("run-now"), /Menu repeats/);
  assert.deepEqual(calls.map((c) => c.purpose), ["menu", "menu"]);
  assert.equal(files[state], undefined);
});

test("an expired review window stops repair before another paid call", async () => {
  const { outputs, calls, rt, act } = household();
  outputs.recipes.meals[2].recipe.lines[0].display = "cooked rice";
  rt.now = () => new Date(calls.some((c) => c.purpose === "recipes")
    ? "2026-01-04T12:00:00Z" : week.trigger);
  await assert.rejects(act("tick"), /Shopping cutoff passed/);
  assert.ok(!calls.some((c) => c.purpose === "repair"));
});
