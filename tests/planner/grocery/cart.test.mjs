import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { plan, approve, cart } from "../fixtures/index.mjs";
import { digest } from "../../../src/meal-planner/contracts/index.ts";
import {
  prepareGroceryInput,
  buildCart,
  manualContent,
} from "../../../src/meal-planner/grocery/index.ts";

const now = new Date(plan.generatedAt);
const model = {
  call: () =>
    assert.fail("Generated grocery processing must preserve exact quantities"),
};
function project(plan) {
  const result = { purchases: [], pantry: [] };
  for (const { slotId, recipe } of plan.meals) {
    for (const { kind, ...fields } of recipe.lines) {
      if (kind === "PREPARED") continue;
      const list = kind === "PANTRY" ? result.pantry : result.purchases;
      list.push({
        ...fields,
        slotId,
        recipeId: recipe.id,
        title: recipe.title,
      });
    }
  }
  return result;
}
const prepare = (projection = project(plan)) =>
  prepareGroceryInput(
    JSON.parse(JSON.stringify(plan)),
    (p) => digest(p) === approve.digest,
    () => projection,
  );

test("strict approval before projection and integrity through cart build", async () => {
  assert.throws(() =>
    prepareGroceryInput({ ...plan, kind: "manual" }, () => true, project),
  );
  assert.throws(() => prepareGroceryInput([plan, plan], () => true, project));
  assert.throws(
    () =>
      prepareGroceryInput(
        plan,
        () => false,
        () => assert.fail(),
      ),
    /approval/,
  );
  const input = prepare();
  await assert.rejects(buildCart({ ...input }, [], now, model), /approved/);
  input.projection.purchases[0].amount++;
  await assert.rejects(buildCart(input, [], now, model), /approved/);
});

test("one raw chicken, no prepared or assumed staples, source links and separate preference update", async () => {
  const existing = [];
  const input = prepare();
  const { cart: output, preferences } = await buildCart(
    input,
    existing,
    now,
    model,
  );
  assert.deepEqual(output.sourceFiles, cart.sourceFiles);
  assert.equal(output.generatedAt, cart.generatedAt);
  assert.equal(output.normalItems.length, 8);
  assert.equal(input.projection.pantry.length, 7);
  assert.ok(!output.normalItems.some((i) => i.name === "salt"));
  assert.deepEqual(
    output.normalItems
      .filter((i) => /chicken/.test(i.name))
      .map((i) => [i.quantity, i.unit, i.sourceRecipes]),
    [[600, "G", ["chicken skillet"]]],
  );
  assert.equal(existing.length, 0);
  assert.equal(preferences.length, 8);
});

const pref = {
  id: "beans",
  name: "Beans",
  aliases: ["Pinto"],
  category: "PANTRY",
  unit: "CAN",
  packageSize: 300,
  packageSizeUnit: "G",
  preferredBrands: ["Best"],
  excludedBrands: ["Bad"],
  dietaryTags: ["organic"],
  allowSubstitutions: false,
  requiredVendor: "INSTACART",
  preferredInstacartStore: "Local",
  isSpecialty: false,
  searchQuery: "Beans",
  updatedAt: plan.generatedAt,
};
const line = project(plan).purchases[0];
function projection(unit = "KG") {
  return {
    pantry: [],
    purchases: [
      { ...line, name: "Pinto", amount: 100, tags: ["low sodium"] },
      { ...line, title: "Soup", name: " beans ", amount: 0.2, unit },
    ],
  };
}

test("aliases aggregate before retail rounding, vendor and brand constraints retained", async () => {
  const { cart, preferences } = await buildCart(
    prepare(projection()),
    [pref],
    now,
    model,
  );
  assert.deepEqual(preferences, [pref]);
  assert.deepEqual(cart.normalItems, []);
  const [item] = cart.specialtyItems;
  assert.equal(item.quantity, 1);
  assert.equal(item.unit, "CAN");
  assert.equal(item.category, "PANTRY");
  assert.deepEqual(item.sourceRecipes, [line.title, "Soup"]);
  assert.equal(item.searchQuery, "Best organic low sodium Beans");
  assert.deepEqual(item.excludedBrands, ["Bad"]);
  assert.equal(item.requiredVendor, "INSTACART");
  assert.equal(item.preferredInstacartStore, "Local");
  assert.equal(item.allowSubstitutions, false);
  const more = projection();
  more.purchases[0].amount++;
  assert.equal(
    (await buildCart(prepare(more), [pref], now, model)).cart.specialtyItems[0]
      .quantity,
    2,
  );
});

test("incompatible amounts and pantry alias conflicts fail closed", async () => {
  await assert.rejects(
    buildCart(prepare(projection("ML")), [pref], now, model),
    /units/,
  );
  const mixed = projection();
  mixed.pantry.push(mixed.purchases.pop());
  await assert.rejects(
    buildCart(prepare(mixed), [pref], now, model),
    /Conflicting/,
  );
});

test("manual CLI handles legacy text and history offline, rejects generated input before IO", (t) => {
  for (const value of [
    JSON.stringify(plan),
    '{"kind":"nourish-week-v1",',
    '{"kind":"nourish-week-v2"}',
  ]) {
    assert.throws(() => manualContent(value), /approval/);
  }
  const cwd = mkdtempSync(join(tmpdir(), "manual-plan-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "data"));
  writeFileSync(join(cwd, "plan.md"), "# Beans");
  writeFileSync(join(cwd, "more.txt"), "More beans");
  const cli = new URL("../../../src/run-brain.ts", import.meta.url);
  const env = {
    ...process.env,
    MEAL_PLAN_FILES: "plan.md\nmore.txt",
    OPENAI_API_KEY: "",
  };
  const run = (code) =>
    execFileSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        "--input-type=module",
        "-e",
        'import {main} from "' +
          cli.href +
          '";import assert from "node:assert/strict";' +
          code,
      ],
      { cwd, env },
    );
  run(`await main({chat:{completions:{parse:async ({messages})=>{
   assert.match(messages[1].content,/# Beans[\\s\\S]*More beans/);
   return {choices:[{message:{parsed:{items:[{name:"Beans",category:"PANTRY",baseSearchQuery:"Beans",quantity:1,unit:"CAN",sourceRecipes:["Beans"]}]}}}]};
 }}}});`);
  const latest = readFileSync(
    join(cwd, "data/output/latest_cart.json"),
    "utf8",
  );
  const history = join(cwd, "data/output/history");
  const [file] = readdirSync(history);
  assert.equal(readFileSync(join(history, file), "utf8"), latest);
  assert.equal(JSON.parse(latest).normalItems[0].name, "Beans");
  writeFileSync(join(cwd, "more.txt"), JSON.stringify(plan));
  run("await assert.rejects(main(),/approval/);");
  assert.equal(readdirSync(history).length, 1);
});
