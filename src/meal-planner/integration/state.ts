import { z } from "zod";
import { Memory, RecipeVersion, Review } from "../contracts/index.js";

export const root = "data/meal-planner/";
export const statePath = root + "state.json";
export const State = z.strictObject({
  version: z.literal(1),
  reviews: z.array(Review),
  recipeVersions: z.array(RecipeVersion).default([]),
  memory: Memory,
  completed: z.array(
    z.strictObject({
      start: z.iso.date(),
      digest: z.string(),
      cartId: z.string(),
    }),
  ),
});
