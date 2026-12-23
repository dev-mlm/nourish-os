import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const { TARGET_BRANCH: branch, PREFERENCE_UPDATES: payload } = process.env;
const ref = `refs/heads/${branch}`;
const database = "data/preferences.json";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function remoteTip() {
  git("fetch", "--no-tags", "origin", ref);
  return git("rev-parse", "FETCH_HEAD");
}

async function publish() {
  if (!branch) throw new Error("Missing TARGET_BRANCH.");
  git("check-ref-format", ref);
  let patches;
  try {
    patches = JSON.parse(payload);
  } catch {
    throw new Error("Missing or malformed PREFERENCE_UPDATES JSON.");
  }
  if (!Array.isArray(patches) || patches.some(p => typeof p?.name !== "string" || !p.name.trim())) {
    throw new Error("Expected an array of preference updates with nonempty names.");
  }
  if (!patches.length) return;

  for (let attempt = 1; attempt <= 3; attempt++) {
    if (git("status", "--porcelain", "--untracked-files=no")) {
      throw new Error("Preference publishing requires a clean checkout.");
    }
    const base = remoteTip();
    git("switch", "--detach", base);
    git("ls-files", "--error-unmatch", database);

    // Validation errors from the schema may contain private payload values.
    try {
      execFileSync("npm", ["run", "sync-prefs"], { stdio: "ignore" });
    } catch {
      throw new Error("Preference validation or processing failed. Check the updates schema and database.");
    }
    git("add", "--", database);
    if (!git("diff", "--cached", "--name-only", "--", database)) return;
    git("-c", "user.name=muse-edge-bot", "-c", "user.email=muse@users.noreply.github.com",
      "commit", "-m", "chore(db): update item preferences from Muse", "--", database);

    try {
      git("push", "origin", `HEAD:${ref}`);
      return;
    } catch (error) {
      const tip = remoteTip();
      // A lost push acknowledgement must not cause a second application.
      if (git("merge-base", "HEAD", tip) === git("rev-parse", "HEAD")) return;
      if (attempt === 3 || tip === base || git("merge-base", base, tip) !== base) throw error;
      console.warn("Branch advanced. Reapplying updates to the latest preferences.");
      await delay(250 * attempt);
    }
  }
}

publish().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
