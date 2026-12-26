import { renderCardsHtml } from "../src/recipe-cards/template.ts";
import { cards, layouts } from "../tests/planner/recipe-cards/examples.mjs";

// Synthetic examples only. No planner state or arbitrary recipe input.
process.stdout.write(renderCardsHtml(cards, { layouts }));
