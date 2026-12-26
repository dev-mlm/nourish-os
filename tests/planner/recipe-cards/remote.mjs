import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memory } from "../fixtures/index.mjs";

export function plannerRemote(t) {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "planner-cards-"));
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });
  const git = (...args) => execFileSync("git", args, { cwd: dir });
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", dir);
  process.chdir(dir);
  mkdirSync("data/meal-planner", { recursive: true });
  function save(row) {
    writeFileSync("data/meal-planner/state.json", JSON.stringify({
      version: 1, reviews: [row], memory, completed: [],
    }));
  }
  function commit() {
    git("add", "data/meal-planner/state.json");
    git("-c", "user.name=test", "-c", "user.email=test@example.org",
      "commit", "--no-gpg-sign", "-qm", "checkpoint");
  }
  return { save, commit };
}
