import test from "node:test";
import assert from "node:assert/strict";
import { config, fake, plan, drafts } from "../fixtures/index.mjs";
import { root, run } from "../../../src/meal-planner/integration/index.ts";
import { ports } from "../../../src/meal-planner/integration/ports.ts";
import { meter } from "../../../src/meal-planner/integration/meter.ts";

// Synthetic 17-slot schedule and error transitions from the January 4 run.
// History matches only by ingredient signature, which is unavailable at menu time.
const settings = ports.parseConfig({
  ...config,
  schedule: config.schedule.map(({ day, dinner }, i) => ({
    day,
    dinner,
    ...(i < 5 && { lunch: 400 }),
    ...(i < 2 && { breakfast: 400, snacks: i ? [150] : [150, 200] }),
  })),
});
const now = new Date("2027-01-02T11:00:00Z");
const week = ports.resolveWeek(settings, now);
const initial = week.slots.map(({ id: slotId, calories }, i) => {
  const recipe = structuredClone(plan.meals[2].recipe);
  Object.assign(recipe, {
    id: "initial-" + i,
    title: "Plate " + i,
    calories,
    equipment: [],
    method: "assemble",
    steps: ["Combine."],
    assembly: "Combine.",
  });
  recipe.lines = [{ ...recipe.lines[0], name: "fruit " + i, display: "600 g" }];
  if (i === 6 || i === 11) recipe.steps = ["Boil water."];
  return { slotId, recipe };
});
const history = initial.flatMap(({ recipe }, i) =>
  [0, 2, 5, 6].includes(i)
    ? []
    : [
        {
          start: "2026-12-28",
          title: "Earlier plate " + i,
          recipeId: "prior-" + i,
          key: ports.similarityKey(recipe),
        },
      ],
);

for (const recover of [false, true]) {
  test(
    "January 4 repair sequence " +
      (recover ? "reaches review" : "fails closed"),
    async (t) => {
      const files = { [root + "config.json"]: settings };
      const rt = fake([], files);
      rt.now = () => now;
      const outcomes = [];
      t.mock.method(console, "info", (label, json) => {
        if (label === "Planner repair outcome") outcomes.push(JSON.parse(json));
      });
      const reports = [];
      t.mock.method(console, "warn", (label, json) => {
        if (label === "Planner validation before repair")
          reports.push(JSON.parse(json).issues);
      });
      const batches = [];
      rt.model = (start, cap) =>
        meter(rt, start, cap, async ({ purpose, input }) => {
          let value;
          const rows = input.requested.map((id) =>
            initial.find((m) => m.slotId === id),
          );
          if (purpose === "menu")
            value = {
              menu: rows.map(({ slotId, recipe }) => ({
                slotId,
                title: recipe.title,
                description: "Serve",
                favoriteId: null,
              })),
            };
          else if (purpose === "components")
            value = {
              coordination: rows.map(({ slotId }) => ({
                slotId,
                instructions: "Serve",
                reservations: [],
              })),
            };
          else if (purpose === "recipes") value = { meals: drafts(rows) };
          else {
            assert.equal(purpose, "repair");
            batches.push(input);
            const second = batches.length > 2;
            const meals = structuredClone(input.editableMeals);
            for (const { recipe, slotId } of meals) {
              const i = initial.findIndex((m) => m.slotId === slotId);
              if (second && recover) {
                recipe.title = "Replacement " + i;
                recipe.lines[0].name = "vegetable " + i;
                recipe.lines[0].display = "600 g";
                recipe.steps = ["Combine."];
              } else if (i === 6) {
                recipe.lines[0].display = "600 g cooked rice";
                recipe.steps = ["Combine."];
              } else if (second && i === 15) {
                recipe.title = initial[2].recipe.title;
                recipe.lines[0].name = "vegetable";
              }
            }
            value = { meals: drafts(meals) };
          }
          return { value, input: 100, output: 100 };
        });
      const attempt = run(
        rt,
        {
          ...ports,
          buildContext: () => ({
            history,
            favorites: [],
            signals: [],
          }),
        },
        "run-now",
      );
      if (recover) {
        assert.equal(await attempt, "draft");
        const review = files[root + "state.json"].reviews[0];
        assert.equal(review.approval, null);
        assert.equal(review.published, false);
        assert.equal(outcomes[1].cleared, 15);
        assert.deepEqual(outcomes[1].stalled, []);
      } else {
        await assert.rejects(attempt, (error) => {
          assert.match(error.message, /after two repair rounds/);
          assert.deepEqual(counts(error.validationIssues), {
            cooldown: 12,
            dinner: 1,
            prepared_input: 1,
            "lunch-cooking": 1,
          });
          return true;
        });
        assert.equal(files[root + "state.json"], undefined);
      }
      assert.equal(files["data/output/latest_cart.json"], undefined);
      assert.deepEqual(counts(reports[0]), {
        cooldown: 13,
        "lunch-cooking": 2,
      });
      assert.deepEqual(counts(reports[1]), {
        cooldown: 13,
        "lunch-cooking": 1,
        prepared_input: 1,
      });
      assert.equal(outcomes[0].persistent, 14);
      assert.equal(outcomes[0].stalled.length, 14);
      assert.equal(outcomes[0].introduced, 1);
      assert.equal(outcomes[0].cleared, 1);
      assert.equal(batches.length, 4);
      const first = batches[0].instructions;
      const thursday = first.find((x) => x.slotId === "2027-01-07-lunch");
      assert.deepEqual(thursday.rules, ["cooldown", "lunch-cooking"]);
      assert.equal(thursday.matches[0].field, "key");
      assert.equal(thursday.matches[0].historical.title, "Earlier plate 11");
      const retry = batches.slice(2).flatMap((b) => b.instructions);
      assert.ok(retry.every((x) => x.action === "replace" && x.rejected));
      assert.ok(
        batches[3].referenceOnly.some(
          (m) =>
            m.slotId === initial[7].slotId &&
            m.title === (recover ? "Replacement 7" : "Plate 7"),
        ),
      );
    },
  );
}

function counts(issues) {
  const result = {};
  for (const { code } of issues) result[code] = (result[code] ?? 0) + 1;
  return result;
}

test("a new error on a previously valid slot gets a targeted edit", async () => {
  const previous = structuredClone(plan);
  const current = structuredClone(plan);
  const slots = current.meals.slice(2, 4).map((m) => m.slotId);
  const errors = slots.map((slotId) => ({
    slotIds: [slotId],
    code: "time",
    scope: "recipes",
    severity: "error",
    message: "time",
  }));
  let instructions;
  const model = {
    async call({ input }) {
      instructions = input.instructions;
      return { meals: drafts(input.editableMeals) };
    },
  };
  await ports.repair(
    {
      model,
      week: current.week,
      config,
      context: { history: [], favorites: [], signals: [] },
    },
    current,
    errors,
    { previous, stalled: [slots[0]] },
  );
  assert.deepEqual(
    instructions.map((x) => x.action),
    ["replace", "edit"],
  );
  assert.equal(instructions[1].rejected, undefined);
});
