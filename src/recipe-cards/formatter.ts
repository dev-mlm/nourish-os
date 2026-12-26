import type { Recipe, Slot } from "../meal-planner/contracts/index.js";

export type Card = { slot: Slot; recipe: Recipe };

const date = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric",
});

export function escapeText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function formatCard({ slot, recipe }: Card, names: Map<string, string>) {
  const groups: Record<
    "Purchase" | "Pantry" | "Prepared", string[]
  > = { Purchase: [], Pantry: [], Prepared: [] };
  for (const line of recipe.lines) {
    const prepared = line.kind === "PREPARED";
    const name = prepared ? names.get(line.componentId) : line.name;
    // Some planner records contain only the quantity in display.
    const quantityOnly = /^[\d\s.,/¼½¾⅓⅔⅛⅜⅝⅞-]+(?:g|kg|oz|lb[s]?|fl[ _]oz|ml|l|gal|qt|pt|cups?|tsp|tbsp|count|cans?|jars?|bottles?|box(?:es)?|bags?|bunch(?:es)?|packs?)?$/i;
    const label = name && quantityOnly.test(line.display)
      ? line.display + " " + name : line.display;
    groups[prepared ? "Prepared" : line.kind === "PANTRY" ? "Pantry" : "Purchase"].push(label);
  }
  const components = recipe.components.map((c) => {
    const unit = c.unit === "FL_OZ" ? "fl oz" : c.unit.toLowerCase();
    return `${c.name} — yields ${c.yield} ${unit}, reserve ${c.reserved} ${unit}`;
  });
  return {
    date: date.format(new Date(slot.date)),
    groups: { ...groups, Equipment: recipe.equipment },
    components,
  };
}
