import test from "node:test";
import assert from "node:assert/strict";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { renderApprovedWeek } from "../../../src/recipe-cards/pdf.ts";
import { digest } from "../../../src/meal-planner/contracts/index.ts";
import { transition } from "../../../src/meal-planner/review/index.ts";
import { approve, plan, review, week } from "../fixtures/index.mjs";
import { plannerRemote } from "./remote.mjs";
import { cards } from "./examples.mjs";

async function inspect(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      assert.deepEqual(page.view, [0, 0, 612, 792]);
      const { items } = await page.getTextContent();
      const text = items.map((item) => item.str).join(" ").replace(/\s+/g, " ").trim();
      assert.ok(text.length, "blank page");
      assert.doesNotMatch(text, /[\u0000\uFFFD□]/);
      pages.push({ text, positions: items.map((item) => item.transform) });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

test("drafts cannot start a PDF batch", async (t) => {
  const { save, commit } = plannerRemote(t);
  save(review);
  commit();
  await assert.rejects(renderApprovedWeek(week.start), /approval/);
});

test("approved offline prints preserve content, boundaries and layout", async (t) => {
  const { save, commit } = plannerRemote(t);
  const meals = structuredClone(cards).map(({ slot, recipe }) => ({ slotId: slot.id, recipe }));
  meals[0].recipe.steps.push("Serve ½ cup crème fraîche at 40°F — ⅓ tsp salt.");
  meals[1].recipe.steps = Array.from({ length: 10 }, (_, i) =>
    `Stage ${i + 1}. Stir the ingredients gently and set aside the reserved portion.`);
  meals[3].recipe.steps.push("Final instruction: finish with lemon.");
  meals[3].recipe.storage = "Store the remaining portions separately.";
  const candidate = {
    ...plan, meals, week: { ...week, slots: cards.map((c) => c.slot) },
  };
  save(transition({ ...review, plan: candidate },
    { ...approve, digest: digest(candidate) }, new Date(week.trigger)));
  commit();
  const result = await renderApprovedWeek(week.start);
  assert.equal(result.digest, digest(candidate));
  assert.deepEqual(result.individuals.map((c) => c.slotId), meals.map((m) => m.slotId));
  const sheets = [];
  for (const [i, card] of result.individuals.entries()) {
    const pages = await inspect(card.bytes);
    const text = pages.map((p) => p.text).join(" ");
    const { recipe } = meals[i];
    assert.ok(pages[0].text.includes(recipe.title), pages[0].text);
    let cursor = 0;
    for (const step of [...recipe.steps, recipe.storage].filter(Boolean)) {
      const index = text.indexOf(step, cursor);
      assert.ok(index >= 0, step + " missing in " + text);
      cursor = index + step.length;
    }
    if (i === 3) assert.ok(pages.length > 1);
    else assert.equal(pages.length, 1, card.slotId + " " + card.layout);
    sheets.push(...pages);
  }
  assert.deepEqual(result.individuals.map((c) => c.layout),
    ["standard", "compact", "standard", "flow"]);
  assert.deepEqual(await inspect(result.weekly), sheets);
  const repeat = await renderApprovedWeek(week.start);
  assert.deepEqual(await inspect(repeat.weekly), sheets);
});
