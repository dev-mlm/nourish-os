import { appendFileSync } from "node:fs";
import { checkDelivery, renderDelivery } from "../src/recipe-cards/delivery.ts";

const env = process.env;
const output = (value) => appendFileSync(env.GITHUB_OUTPUT, value + "\n");
if (process.argv[2] === "check") {
  const result = await checkDelivery(env);
  output(`key=${result.key}\nrender=${result.render}`);
  if (!result.render)
    appendFileSync(env.GITHUB_STEP_SUMMARY, `[Download verified recipe cards](${result.url})\n`);
} else if (process.argv[2] === "render") {
  output(`directory=${await renderDelivery(env)}`);
} else {
  throw Error("Expected check or render");
}
