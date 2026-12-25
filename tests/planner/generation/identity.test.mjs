import test from "node:test";
import assert from "node:assert/strict";
import { zodResponseFormat } from "openai/helpers/zod";
import {
  config,
  week,
  plan,
  context,
  drafts,
  coordination,
  bodies,
} from "../fixtures/index.mjs";
import {
  generateRecipes,
  repair,
  proposeReplacements,
} from "../../../src/meal-planner/generation/index.ts";
import {
  contentOf,
  RecipeCatalog,
  repeats,
} from "../../../src/meal-planner/generation/identity.ts";
import { projectRequirements } from "../../../src/meal-planner/validation/index.ts";

const original = plan.meals[3].recipe;
const body = contentOf(original);
const altered = { ...body, steps: [...body.steps, "Serve immediately."] };
function inputFor(slots, respond) {
  const calls = [];
  const input = {
    config,
    context,
    week: { ...week, slots },
    model: {
      async call(request) {
        calls.push(request);
        const schema = zodResponseFormat(request.schema, request.purpose)
          .json_schema.schema;
        const props =
          request.purpose === "options"
            ? schema.properties.options.items.properties.meals.items.properties
                .recipe.properties
            : schema.properties.meals.items.properties.recipe.properties;
        assert.ok(!("id" in props || "version" in props));
        return request.schema.parse(respond(request.input));
      },
    },
  };
  return { input, calls };
}
const snack = (id, calories = 150) => ({
  id,
  calories,
  date: "2026-01-05",
  meal: "snack",
});
const notes = (slots) =>
  slots.map(({ id }) => ({ ...coordination[3], slotId: id }));
const entry = ({ id }) => ({
  slotId: id,
  title: "Bean dip",
  description: "Beans and herbs",
  favoriteId: null,
});

test("a repeated snack across a batch boundary is generated once and purchased once per serving", async () => {
  const slots = Array.from({ length: 14 }, (_, i) => snack("slot-" + i));
  const menu = slots.map((slot, i) => ({
    ...entry(slot),
    title: i === 13 ? "  BEAN   DIP " : i === 0 ? "Bean dip" : "Snack " + i,
  }));
  const { input, calls } = inputFor(slots, ({ requested }) => ({
    meals: drafts(
      requested.map((slotId) => ({
        slotId,
        recipe: { ...original, title: slotId, calories: 150 },
      })),
    ).reverse(),
  }));
  const meals = await generateRecipes(input, menu, notes(slots));
  assert.deepEqual(
    calls.map((c) => c.input.requested.length),
    [12, 1],
  );
  assert.equal(calls[0].input.repeatOf["slot-13"], "slot-0");
  assert.equal(meals[13].recipe, meals[0].recipe);
  assert.deepEqual(
    meals.map((m) => m.slotId),
    slots.map((s) => s.id),
  );
  const purchases = projectRequirements({
    ...plan,
    week: input.week,
    meals,
  }).purchases;
  assert.equal(
    purchases.filter((p) => p.recipeId === meals[0].recipe.id).length,
    2,
  );
});

test("repeats respect meal type, calories, distinct variations, favorites and dependencies", () => {
  const slots = [
    snack("a"),
    snack("b"),
    snack("c", 200),
    snack("d"),
    snack("e"),
    snack("f"),
    snack("g"),
    ...["breakfast", "breakfast", "dinner", "dinner", "lunch", "lunch"].map(
      (meal, i) => ({ ...snack("other-" + i), meal }),
    ),
  ];
  const menu = slots.map(entry);
  menu[3].description = "Beans with chili";
  menu[4].favoriteId = "saved";
  const schedule = new Map([
    ["f", { components: [{}], prepared: [] }],
    ["g", { components: [], prepared: [{}] }],
  ]);
  assert.deepEqual(
    [...repeats({ ...week, slots }, menu, schedule)],
    [
      ["b", "a"],
      ["other-1", "other-0"],
    ],
  );
});

test("same content reuses identity; even a punctuation variation cannot collide or depend on slot order", async () => {
  const slots = [snack("one"), snack("two"), snack("three")];
  async function build(order) {
    const { input } = inputFor(order, ({ requested }) => ({
      meals: drafts(
        requested.map((slotId) => ({
          slotId,
          recipe:
            slotId === "two"
              ? {
                  ...original,
                  steps: [original.steps[0] + ".", ...original.steps.slice(1)],
                }
              : original,
        })),
      ),
    }));
    const meals = await generateRecipes(
      input,
      order.map((s) => ({ ...entry(s), description: s.id })),
      notes(order),
    );
    return Object.fromEntries(meals.map((m) => [m.slotId, m.recipe]));
  }
  const result = await build(slots);
  assert.equal(result.one.id, result.three.id);
  assert.notEqual(result.one.id, result.two.id);
  assert.equal(result.one.version, 1);
  assert.deepEqual(result, await build([...slots].reverse()));
});

test("legacy favorites retain their immutable identity and edits fork a separate recipe", () => {
  const favorite = { ...original, id: "legacy", version: 7 };
  const book = new RecipeCatalog([], [favorite]);
  assert.deepEqual(book.identify(body), favorite);
  const fork = book.identify(altered, favorite);
  assert.notEqual(fork.id, favorite.id);
  assert.equal(fork.version, 1);
  assert.deepEqual(book.identify(body), favorite);
  assert.throws(
    () => book.remember({ ...favorite, steps: altered.steps }),
    /Conflicting recipe version/,
  );
});

test("repeated repairs share one correction, preserve unaffected slots and advance past archived versions", async () => {
  const slots = ["one", "two", "three"].map((id) => snack(id));
  const meals = slots.map(({ id: slotId }) => ({ slotId, recipe: original }));
  const current = { ...plan, week: { ...week, slots }, meals };
  const book = new RecipeCatalog([], [], meals);
  const archived = book.identify({ ...body, calories: 160 }, original);
  const { input, calls } = inputFor(slots, ({ requested }) => ({
    meals: drafts(requested.map((slotId) => ({ slotId, recipe: altered }))),
  }));
  input.recipeVersions = book.snapshot();
  const issues = slots
    .slice(0, 2)
    .map(({ id }, i) => ({
      code: "time",
      scope: "recipes",
      severity: "error",
      slotIds: [id],
      path: "meals." + i + ".recipe.totalMinutes",
      message: "Too slow",
    }));
  const fixed = await repair(input, current, issues);
  assert.deepEqual(calls[0].input.requested, ["one"]);
  assert.equal(fixed[0].recipe, fixed[1].recipe);
  assert.equal(fixed[0].recipe.id, original.id);
  assert.equal(fixed[0].recipe.version, archived.version + 1);
  assert.equal(fixed[2], meals[2]);
  assert.equal(original.version, 1);
});

test("veto forks each option without altering other servings of the same recipe", async () => {
  const slots = [snack("one"), snack("two")];
  const meals = slots.map(({ id: slotId }) => ({ slotId, recipe: original }));
  const { input } = inputFor(slots, () => ({
    explanation: "",
    options: ["dip", "toast"].map((id) => ({
      id,
      impact: "test",
      meals: bodies([{ slotId: "one", recipe: { ...original, title: id } }]),
    })),
  }));
  const { options } = await proposeReplacements(
    input,
    { ...plan, week: { ...week, slots }, meals },
    "one",
    "change",
  );
  assert.equal(
    new Set([original.id, ...options.map((o) => o.meals[0].recipe.id)]).size,
    3,
  );
  for (const o of options) assert.equal(o.meals[1], meals[1]);
});
