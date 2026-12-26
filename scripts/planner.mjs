import { safeReason, withDiagnostics } from "../src/meal-planner/trace.ts";
import { appendFileSync, readFileSync } from "node:fs";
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
  await withDiagnostics(
    authorized.diagnostics ? env.RUNNER_TEMP : undefined,
    authorized.action,
    async () => {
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
        approvalSaved(identity) {
          try {
            appendFileSync(env.GITHUB_OUTPUT, `approval=${JSON.stringify(identity)}\n`);
          } catch {
            console.warn("::warning::Recipe card signal failed. Retry cards by week.");
          }
        },
        now: () => new Date(),
        model: (start, cap) =>
          meter(store, start, cap, openAI(env.OPENAI_API_KEY)),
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
    },
  );
} catch (error) {
  const fields = error.issues?.map((i) => i.path.join("."));
  console.error(
    "Planning failed.",
    safeReason(error) ??
      fields ??
      "Check authorization, current revision, cap, provider, shopping cutoff and branch tip.",
  );
  if (error.validationIssues?.length)
    console.error("Validation issues:", JSON.stringify(error.validationIssues));
  process.exitCode = 1;
}
