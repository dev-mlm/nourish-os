import test from "node:test";
import { withDiagnostics } from "../../../src/meal-planner/trace.ts";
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

test("mixed carrots preserve amounts, attribution and a single reusable preference", async () => {
  const purchases = [8, 8, 2].map((amount, i) => ({
    ...line,
    name: "carrots",
    amount,
    unit: i === 2 ? "COUNT" : "OZ",
    title: i === 2 ? "Lo Mein" : "Wraps",
  }));
  const input = prepare({ purchases, pantry: [] });
  const { cart, preferences } = await buildCart(input, [], now, model);
  assert.equal(preferences.length, 1);
  assert.deepEqual(
    cart.normalItems.map((i) => [i.quantity, i.unit, i.sourceRecipes]),
    [
      [16, "OZ", ["Wraps"]],
      [2, "COUNT", ["Lo Mein"]],
    ],
  );
  assert.equal(new Set(cart.normalItems.map((i) => i.id)).size, 2);
  const next = await buildCart(input, preferences, now, model);
  assert.deepEqual(next.cart.normalItems, cart.normalItems);
  assert.deepEqual(next.preferences, preferences);
});

test("package counts combine with measured contents while other dimensions stay separate", async () => {
  const mixed = projection("ML");
  mixed.purchases.push(
    { ...line, name: "Beans", amount: 1, unit: "CAN", title: "Rice" },
    { ...line, name: "Pinto", amount: 0.001, unit: "L", title: "Soup" },
  );
  const { cart, preferences } = await buildCart(
    prepare(mixed),
    [pref],
    now,
    model,
  );
  assert.deepEqual(preferences, [pref]);
  const [cans, volume] = cart.specialtyItems;
  assert.deepEqual(
    [cans.unit, cans.quantity, cans.packageSize],
    ["CAN", 2, 300],
  );
  assert.deepEqual(
    [volume.unit, volume.quantity, volume.sourceRecipes],
    ["ML", 1.2, ["Soup"]],
  );
  assert.ok(!("packageSize" in volume));
  assert.ok(!("packageSizeUnit" in volume));
  assert.equal(volume.requiredVendor, pref.requiredVendor);
  assert.equal(volume.allowSubstitutions, false);
  assert.deepEqual(volume.dietaryTags, ["organic", "low sodium"]);
});

test("failed publication diagnostics include unit splits and malformed package details", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cart-"));
  t.after(() => rmSync(dir, { recursive: true }));
  await assert.rejects(
    withDiagnostics(dir, "event", async () => {
      await buildCart(prepare(projection("ML")), [pref], now, model);
      await buildCart(
        prepare(projection("ML")),
        [{ ...pref, packageSize: undefined }],
        now,
        model,
      );
    }),
    /Incomplete package size/,
  );
  const report = JSON.parse(
    readFileSync(join(dir, "planner-diagnostics.json"), "utf8"),
  );
  assert.deepEqual(
    report.events.map((e) => e.reason),
    ["split", "quantity-error"],
  );
  assert.equal(report.events[0].ingredient, "Beans");
  assert.deepEqual(report.events[0].units, ["G", "ML"]);
  assert.equal(report.failure.reason, "Incomplete package size");
  assert.doesNotMatch(JSON.stringify(report), /Soup|Best|organic|INSTACART/);
});

test("pantry alias conflicts fail closed", async () => {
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
