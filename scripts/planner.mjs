import { readFileSync } from "node:fs";
import { run } from "../src/meal-planner/integration/index.ts";
import { authorize } from "../src/meal-planner/integration/auth.ts";
import { checkout } from "../src/meal-planner/integration/store.ts";
import { meter, openAI } from "../src/meal-planner/integration/meter.ts";
import { ports } from "../src/meal-planner/integration/ports.ts";
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
try {
  const env = process.env;
  const local = process.argv[2] === "dry-run";
  const authorized = local
    ? { action: "dry-run" }
    : authorize(env, json(env.GITHUB_EVENT_PATH));
  const store = local
    ? {
        read(path) {
          try {
            return json(path);
          } catch (e) {
            if (e.code !== "ENOENT") throw e;
          }
        },
        publish() {
          throw Error("Dry run cannot write");
        },
      }
    : checkout(authorized.branch);
  const runtime = {
    ...store,
    now: () => new Date(),
    model: (start, cap) => meter(store, start, cap, openAI(env.OPENAI_API_KEY)),
  };
  const result = await run(
    runtime,
    ports,
    authorized.action,
    authorized.payload,
  );
  console.log(
    typeof result === "string" || local
      ? result
      : { due: result.due, start: result.week.start },
  );
} catch (error) {
  const fields = error.issues?.map((i) => i.path.join("."));
  const reasons = new Set([
    "Config changed. Regenerate.",
    "Previous paid attempt. Use regenerate.",
    "Missing OPENAI_API_KEY",
    "Weekly API cap exhausted",
    "Existing plan protected",
    "Shopping cutoff passed",
    "Draft invalid or expired",
    "Invalid ingredient allocation",
  ]);
  // Generation shape errors carry only the stage name, never household
  // content, so they are safe to print verbatim.
  const generationError =
    /^Invalid or incomplete \w+ response$/.test(error.message ?? "") ||
    error.message === "Incomplete, duplicate or unexpected slot response" ||
    error.message === "Conflicting recipe version";
  console.error(
    "Planning failed.",
    reasons.has(error.message) || generationError
      ? error.message
      : (fields ??
          "Check authorization, current revision, cap, provider, shopping cutoff and branch tip."),
  );
  if (error.validationIssues?.length)
    console.error("Validation issues:", JSON.stringify(error.validationIssues));
  process.exitCode = 1;
}
