import { similarityKey } from "../../../src/meal-planner/memory/index.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { plan, context, config, week } from "../fixtures/index.mjs";
import { Issue } from "../../../src/meal-planner/contracts/index.ts";
import {
  projectRequirements,
  validatePlan,
} from "../../../src/meal-planner/validation/index.ts";

function check(edit = () => {}) {
  const p = structuredClone(plan);
  const checks = structuredClone({ context, config, week, evidence: [] });
  checks.similarityKey = (r) =>
    r.lines.map((l) => l.name || l.componentId).join("-");
  edit(
    p.meals.map((m) => m.recipe),
    checks,
    p,
  );
  const issues = validatePlan(p, checks).map((i) => Issue.parse(i));
  return {
    errors: issues.filter((i) => i.severity === "error").map((i) => i.code),
    issues,
    codes: issues.map((i) => i.code),
  };
}
test("one chicken purchase at producer, staples separate, unverified evidence advisory", () => {
  const { errors, codes } = check();
  assert.deepEqual(errors, []);
  assert.ok(codes.includes("nutrition-unknown"));
  assert.ok(codes.includes("price-unknown"));
  const { purchases, pantry } = projectRequirements(plan);
  assert.equal(pantry.length, 7);
  assert.equal(purchases.length, 8);
  assert.deepEqual(
    purchases
      .filter((l) => l.name === "chicken")
      .map((l) => [l.amount, l.slotId, l.recipeId]),
    [[600, week.slots[0].id, "meal-0"]],
  );
});
test("inclusive tolerance, schedule, snacks and household", () => {
  for (const n of [450, 550])
    assert.deepEqual(check(([r]) => (r.calories = n)).errors, []);
  assert.ok(check(([r]) => (r.calories = 449.99)).errors.includes("calories"));
  assert.ok(check((_, c) => (c.config.people = 3)).errors.includes("servings"));
  assert.ok(check((_, c, p) => p.meals.pop()).errors.includes("slot"));
  assert.ok(
    check((_, c, p) => p.meals.push(p.meals[0])).errors.includes("slot"),
  );
  assert.ok(
    check((_, c, p) => {
      p.week.slots[0].meal = c.week.slots[0].meal = "snack";
      p.week.slots[0].calories = c.week.slots[0].calories = 150;
    }).errors.includes("calories"),
  );
  assert.ok(check(([r]) => (r.steps = [])).errors.includes("schema"));
});
test("favorite bypasses history only, identical snacks allowed", () => {
  const recent = (r, c) =>
    c.context.history.push({
      recipeId: "renamed",
      start: "2025-12-29",
      title: "Fish",
      key: c.similarityKey(r),
    });
  assert.ok(check((r, c) => recent(r[2], c)).errors.includes("cooldown"));
  assert.deepEqual(
    check((r, c) => {
      recent(r[2], c);
      c.context.favorites.push(r[2]);
    }).errors,
    [],
  );
  function repeat(r, c, p) {
    p.meals[3].recipe = r[2];
    c.context.favorites.push(r[2]);
  }
  assert.ok(check(repeat).errors.includes("dinner"));
  assert.deepEqual(
    check((r, c, p) => {
      repeat(r, c, p);
      for (const i of [2, 3])
        c.week.slots[i].meal = p.week.slots[i].meal = "snack";
    }).errors,
    [],
  );
});
test("aliases, compound uncertainty, contradictory instructions, equipment and time", () => {
  assert.ok(
    check((r, c) => (c.config.allergens = ["soy"])).errors.includes("excluded"),
  );
  assert.ok(
    check(([r], c) => {
      r.steps.push("Add groundnuts.");
      c.config.allergens = ["peanuts"];
    }).errors.includes("excluded"),
  );
  assert.ok(
    check(([r]) => r.steps.push("Add garlic.")).codes.includes("undeclared"),
  );
  assert.ok(
    check((r, c) => {
      r[2].lines[0].name = "sauce";
      c.config.restrictions = ["gluten free"];
    }).codes.includes("compound"),
  );
  assert.ok(
    check(([r]) => r.equipment.push("grill")).errors.includes("equipment"),
  );
  assert.ok(check(([r]) => (r.activeMinutes = 21)).errors.includes("time"));
  assert.ok(check(([r]) => (r.totalMinutes = 61)).errors.includes("time"));
  assert.ok(check(([r]) => (r.prepSession = true)).errors.includes("prep"));
});
test("lunch excludes hidden cooking, disabled and unavailable reheating", () => {
  const heat = (r) => r[1].steps.push("Reheat in microwave.");
  assert.deepEqual(check(heat).errors, []);
  assert.ok(
    check((r, c) => {
      heat(r);
      c.config.microwave = false;
    }).errors.includes("reheat"),
  );
  assert.ok(
    check((r, c) => {
      heat(r);
      c.config.equipment = [];
    }).errors.includes("reheat"),
  );
  assert.ok(
    check((r) => (r[1].assembly = "Boil pasta")).errors.includes(
      "lunch-cooking",
    ),
  );
});
test("calendar edges include DST and exclude same day, skipped day and cycles", () => {
  function edge(date) {
    return check((_, c, p) => {
      c.week.slots[0].date = p.week.slots[0].date = "2026-03-08";
      c.week.slots[1].date = p.week.slots[1].date = date;
    }).errors;
  }
  assert.deepEqual(edge("2026-03-09"), []);
  for (const date of ["2026-03-07", "2026-03-08", "2026-03-10"])
    assert.ok(edge(date).includes("carryover"));
  assert.ok(
    check(([r, s]) => r.lines.push(s.lines[0])).errors.includes("carryover"),
  );
});
test("reserve, ingredient sources, quantity, unit and producer constraints", () => {
  assert.ok(
    check(([r]) => (r.components[0].reserved = 441)).errors.includes("batch"),
  );
  assert.ok(
    check(([r]) => (r.components[0].rawNames = ["turkey"])).errors.includes(
      "source",
    ),
  );
  assert.ok(check(([, s]) => (s.lines[0].unit = "OZ")).errors.includes("unit"));
  assert.ok(
    check(([, s]) => s.lines.push(s.lines[0])).errors.includes("overdrawn"),
  );
  assert.ok(
    check(([, s]) => (s.lines[0].componentId = "other")).errors.includes(
      "producer",
    ),
  );
  assert.ok(
    check(([, s]) => (s.lines[0].amount = 210)).codes.includes("waste"),
  );
});
test("raw energy allocated between producer and consumer exactly once, cost and freshness evidence", () => {
  function facts(_, c) {
    c.config.groceryUSD = 0;
    for (const [name, kcalPerUnit] of [
      ["chicken", 3],
      ["salt", 0],
      ["lettuce", 0],
    ])
      c.evidence.push({
        name,
        kcalPerUnit,
        unit: "G",
        usdPerUnit: 0.01,
        freshDays: 0,
        source: "synthetic",
      });
  }
  const { errors, codes, issues } = check(facts);
  assert.deepEqual(errors, ["nutrition-target"]); // each gets 450, beyond lunch upper bound of 440
  assert.ok(codes.includes("budget"));
  assert.ok(codes.includes("freshness"));
  assert.equal(
    issues.filter((i) => i.message.includes("450.0 kcal/person")).length,
    2,
  );
});

test("basic utensils and cookware aliases do not allow unavailable appliances or hot lunches", () => {
  assert.deepEqual(
    check(
      ([r]) =>
        (r.equipment = [
          "chef’s knife",
          "cutting board",
          "mixing bowls",
          "measuring cups",
          "large skillet",
          "saucepan",
          "stovetop",
          "InstantPot",
          "air-fryer",
        ]),
    ).errors,
    [],
  );
  assert.ok(
    check(([r]) => (r.equipment = ["blender"])).errors.includes("equipment"),
  );
  assert.ok(
    check(([r], c) => {
      r.equipment = ["skillet"];
      c.config.equipment = ["oven"];
    }).errors.includes("equipment"),
  );
  assert.ok(
    check(([, r]) => (r.equipment = ["frying pan"])).errors.includes(
      "lunch-cooking",
    ),
  );
  assert.deepEqual(
    check(([, r], c) => {
      c.config.equipment = ["microwave"];
      r.steps = ["Reheat cooked chicken in the microwave oven."];
      r.equipment = ["microwave oven"];
    }).errors.filter((e) => e === "lunch-cooking" || e === "reheat"),
    [],
  );
});

test("prepared raw inputs from the December 28 week fail at the offending line", () => {
  for (const [name, display] of [
    ["cooked chicken breast", "10 oz cooked chicken breast, chopped"],
    ["rice", "2 cans cooked rice, about 4 cups total"],
    ["couscous", "6 oz cooked couscous, chilled"], // Both salad lunches
    ["cooked rice", "4 cups cooked rice, chilled"],
    ["PRE-COOKED salmon", "600 g"],
    ["precooked chicken", "600 g"],
    ["leftovers", "600 g"],
    ["salmon", "600 g, RESERVED"],
    ["rice", "chilled"],
    ["chilled chicken breast", "600 g"],
  ]) {
    const { issues } = check(([, , r]) => {
      Object.assign(r.lines[0], { name, display });
      r.steps = ["Cook the rice and salmon."];
    });
    const matches = issues.filter((i) => i.code === "prepared_input");
    assert.equal(matches.length, 1, display);
    const [issue] = matches;
    assert.equal(issue.path, "meals.2.recipe.lines.0");
    assert.equal(issue.scope, "recipes");
    assert.equal(issue.severity, "error");
    assert.deepEqual(issue.slotIds, [week.slots[2].id]);
  }
});

test("a pantry label or existing reservation cannot mask a prepared purchase", () => {
  const { errors } = check(([producer, lunch]) => {
    producer.lines.find((l) => l.kind === "PANTRY").display = "leftover rice";
    lunch.lines.push({ ...producer.lines.find((l) => l.kind === "PURCHASE"),
      display: "220 g cooked chicken" });
  });
  assert.equal(errors.filter((code) => code === "prepared_input").length, 2);
});

test("ordinary retail products and cooking from dry ingredients remain valid", () => {
  for (const name of ["uncooked rice", "dry couscous", "canned beans",
    "sliced turkey", "shredded cheese", "chilled yogurt", "chopped carrots"]) {
    assert.deepEqual(check(([, , r]) => {
      Object.assign(r.lines[0], { name, display: "600 g " + name });
      r.steps = ["Prepare the ingredients and serve."];
    }).errors, []);
  }
});

test("history and dinner conflicts retain all reasons and target only the later dinner", () => {
  const { issues } = check((recipes, checks, p) => {
    checks.similarityKey = similarityKey;
    const r = recipes[2];
    const old = { start: "2025-12-29", recipeId: "old", title: "Older", key: "old" };
    checks.context.history.push(
      { ...old, recipeId: r.id },
      { ...old, title: r.title.toUpperCase() },
      { ...old, key: similarityKey(r) },
    );
    checks.context.favorites.push({ ...r, calories: r.calories + 1 });
    p.meals[3].recipe = r;
  });
  assert.deepEqual(issues.find((i) => i.code === "cooldown").conflicts, [
    { field: "id", source: 0 }, { field: "title", source: 1 }, { field: "key", source: 2 },
  ]);
  const duplicate = issues.find((i) => i.code === "dinner");
  assert.deepEqual(duplicate.slotIds, [week.slots[3].id]);
  assert.deepEqual(duplicate.conflicts, ["id", "title", "key"].map((field) =>
    ({ field, source: week.slots[2].id })));
});
