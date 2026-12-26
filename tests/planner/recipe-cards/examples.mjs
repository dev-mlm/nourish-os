import { Recipe } from "../../../src/meal-planner/contracts/index.ts";
import { plan, week } from "../fixtures/index.mjs";

const base = plan.meals[2].recipe;
const short = {
  ...base,
  title: "Lemon & Dill Salmon",
  method: "Pan sear",
  cuisine: "Pacific Northwest",
  nutritionSource: "Planner estimate",
  equipment: ["Large skillet", "Fish spatula"],
  lines: [
    { ...base.lines[0], display: "600 g salmon fillets" },
    { ...base.lines[0], name: "lemon", amount: 1, unit: "COUNT", display: "1 lemon" },
    { ...base.lines[0], name: "dill", amount: 8, display: "8 g fresh dill" },
    base.lines[1],
  ],
  steps: [
    "Pat the salmon dry and season with salt. Finely chop the dill and cut the lemon into wedges.",
    "Heat the skillet over medium heat. Place the salmon skin side down and cook until the skin is crisp.",
    "Turn the fillets and finish cooking. Divide between two plates and serve with dill and lemon wedges.",
  ],
};
const examples = [
  short,
  { ...plan.meals[0].recipe, prepSession: true, title: "Skillet Chicken" },
  { ...plan.meals[1].recipe, title: "Chicken Salad" },
  { ...short, title: "Salmon for a Crowd", steps: Array(10).fill(short.steps).flat() },
];
const slots = [
  week.slots[0], week.slots[2],
  { ...week.slots[1], id: "2026-01-07-lunch", date: "2026-01-07" },
  week.slots[3],
];
export const cards = examples.map((recipe, i) => ({
  slot: slots[i], recipe: Recipe.parse(recipe),
}));
export const layouts = new Map([
  [cards[1].slot.id, "compact"],
  [cards[3].slot.id, "flow"],
]);
