import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const { GITHUB_REF: branch, GITHUB_OUTPUT: output } = process.env;
const latest = "data/output/latest_cart.json";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function fetchTip() {
  git("fetch", "--no-tags", "origin", branch);
  return git("rev-parse", "FETCH_HEAD");
}

function generate(files) {
  const previous = readFileSync(latest, "utf8").trim();
  const previousId = previous && JSON.parse(previous).cartId;
  execFileSync("npm", ["run", "brain"], {
    env: { ...process.env, MEAL_PLAN_FILES: files },
    stdio: "inherit",
  });

  const bytes = readFileSync(latest);
  const { cartId, generatedAt } = JSON.parse(bytes);
  if (typeof cartId !== "string" || !/^[a-f0-9]{8}/i.test(cartId) || cartId === previousId) {
    throw new Error("The processor did not produce a new cart.");
  }
  const day = new Date(generatedAt).toISOString().slice(0, 10);
  const snapshot = `data/output/history/${day}_${cartId.slice(0, 8)}.json`;
  if (git("ls-files", "--", snapshot) || !readFileSync(snapshot).equals(bytes)) {
    throw new Error("Expected a fresh matching history snapshot.");
  }
  git("add", "--", latest, snapshot, "data/preferences.json");
  git("-c", "user.name=grocery-brain-bot", "-c", "user.email=bot@users.noreply.github.com",
    "commit", "-m", "chore(brain): process meal plans", "--only", "--",
    latest, snapshot, "data/preferences.json");
}

async function publish() {
  if (!branch?.startsWith("refs/heads/") || !output) {
    throw new Error("Expected a branch run with GitHub step outputs.");
  }
  git("check-ref-format", branch);
  const initial = git("rev-parse", "HEAD");
  for (let attempt = 1; attempt <= 3; attempt++) {
    const base = fetchTip();
    git("merge-base", "--is-ancestor", initial, base);
    git("checkout", "--detach", base);
    if (git("status", "--porcelain")) throw new Error("Expected a clean runner checkout.");
    if (git("diff", "--name-only", initial, base, "--", "package.json", "package-lock.json")) {
      execFileSync("npm", ["ci"], { stdio: "inherit" });
    }

    // Each retry uses the original GitHub event but reads current plan contents.
    const files = execFileSync(process.execPath, ["scripts/select-meal-plans.mjs"],
      { encoding: "utf8" }).replace(/\n$/, "");
    if (!files) return;
    generate(files);
    try {
      git("push", "origin", `HEAD:${branch}`);
    } catch (error) {
      const tip = fetchTip();
      if (attempt === 3 || tip === base || tip === git("rev-parse", "HEAD")) throw error;
      git("merge-base", "--is-ancestor", base, tip);
      await delay(250 * attempt);
      continue;
    }
    appendFileSync(output, "published=true\n");
    return;
  }
}

await publish();
