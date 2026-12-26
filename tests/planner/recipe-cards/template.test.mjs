import test from "node:test";
import assert from "node:assert/strict";
import { renderCardsHtml } from "../../../src/recipe-cards/template.ts";
import { cards, layouts } from "./examples.mjs";

const single = (i) => renderCardsHtml(cards, { slotId: cards[i].slot.id, layouts });

test("standalone grayscale cards use recipe nutrition and preserve display text", () => {
  const html = single(0);
  for (const value of [
    "Monday, January 5, 2026", "dinner", "Lemon &amp; Dill Salmon",
    "Pacific Northwest", "Pan sear", "10 min", "30 min", "Est. per person",
    "500 kcal", "Planner estimate", "600 g salmon fillets", "1 g salt",
    "Large skillet", "Fish spatula",
  ]) assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /Assembly|Storage|Prepared|Meal prep|<img|<svg|url\(/);
  assert.equal(html.match(/<article /g).length, 1);
  assert.throws(() => renderCardsHtml(cards, { slotId: "missing" }));
});

test("prep yields and leftover ingredients survive individual card selection", () => {
  const prep = single(1);
  assert.match(prep, /class="compact"/);
  assert.match(prep, /Meal prep/);
  assert.match(prep, /cooked chicken — yields 440 g, reserve 220 g/);
  assert.match(prep, /Refrigerate reserved chicken/);
  const lunch = single(2);
  assert.match(lunch, /Prepared.*220 g cooked chicken/);
  assert.match(lunch, /Combine with lettuce/);
  assert.doesNotMatch(lunch, /Equipment|Pantry|Batch preparation/);
});

test("long layout retains all steps and schedule order without truncation", () => {
  const html = renderCardsHtml(cards, { layouts });
  assert.deepEqual([...html.matchAll(/<article class="(\w+)">/g)].map((m) => m[1]),
    ["standard", "compact", "standard", "flow"]);
  const steps = single(3).split("<ol>")[1].split("</ol>")[0];
  assert.deepEqual([...steps.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]),
    cards[3].recipe.steps);
});

test("recipe text cannot inject markup or load resources", () => {
  const card = structuredClone(cards[0]);
  const payload = '<script>"x" & \'y\'</script>';
  Object.assign(card.recipe, {
    title: payload, storage: payload, steps: [payload], equipment: [payload],
    nutritionSource: payload,
  });
  card.recipe.lines[0].display = payload;
  const html = renderCardsHtml([card]);
  assert.doesNotMatch(html, /<script>/);
  assert.equal(html.split("&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;").length, 7);
});
