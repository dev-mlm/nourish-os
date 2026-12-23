import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const job = new URL("../scripts/brain-job.mjs", import.meta.url);
const paths = "data/meal-plans/one file.md\ndata/meal-plans/two.md";

function fixture(t, mode) {
  const root = mkdtempSync(join(tmpdir(), "brain-job-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "checkout");
  const remote = join(root, "remote.git");
  const log = join(root, "log");
  const env = {
    ...process.env, GITHUB_REF: "refs/heads/test-branch",
    GITHUB_EVENT_NAME: mode === "manual" ? "workflow_dispatch" : "push",
    LOG: log, MODE: mode, PATHS: paths, REMOTE: remote,
    GIT_AUTHOR_NAME: "tester", GIT_AUTHOR_EMAIL: "tester@example.org",
    GIT_COMMITTER_NAME: "tester", GIT_COMMITTER_EMAIL: "tester@example.org",
  };
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const write = (path, content) => writeFileSync(join(cwd, path), content);
  mkdirSync(cwd);
  git("init", "-q", "-b", "test-branch");
  for (const dir of ["scripts", "data/output", "data/meal-plans"]) {
    mkdirSync(join(cwd, dir), { recursive: true });
  }
  for (const path of paths.split("\n")) write(path, "plan");
  writeFileSync(log, "");
  write("data/output/latest_cart.json", "");
  write("data/preferences.json", "[]");
  write("package.json", JSON.stringify({ scripts: { brain: "node processor.mjs" } }));
  write("scripts/select-meal-plans.mjs", `
    const { MODE, PATHS, GITHUB_EVENT_NAME } = process.env;
    if (MODE === "selection-error") process.exit(1);
    if (MODE !== "empty") console.log(GITHUB_EVENT_NAME === "workflow_dispatch" ? PATHS.split("\\n")[0] : PATHS);
  `);
  write("processor.mjs", `
    import fs from "node:fs";
    import { execFileSync } from "node:child_process";
    const { LOG, MODE, REMOTE, MEAL_PLAN_FILES } = process.env;
    fs.appendFileSync(LOG, JSON.stringify(MEAL_PLAN_FILES) + "\\n");
    const count = fs.readFileSync(LOG, "utf8").trim().split("\\n").length;
    if (MODE === "noop") process.exit(0);
    if (MODE === "failure") process.exit(1);
    if (MODE === "exhaust" || (MODE === "race" && count === 1)) {
      const git = (...args) => execFileSync("git", ["--git-dir", REMOTE, ...args], {encoding:"utf8"}).trim();
      const commit = git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "competing push");
      git("update-ref", "HEAD", commit);
    }
    const cart = JSON.stringify({cartId: "abcdef00-" + count, generatedAt: "2026-12-23T12:00:00Z"});
    fs.writeFileSync("data/output/latest_cart.json", cart);
    fs.writeFileSync("data/preferences.json", "[{}]");
    fs.mkdirSync("data/output/history", {recursive:true});
    if (MODE !== "missing") fs.writeFileSync("data/output/history/2026-12-23_abcdef00.json", cart);
  `);
  git("add", ".");
  git("commit", "-qm", "baseline");
  git("clone", "-q", "--bare", ".", remote);
  git("remote", "add", "origin", remote);
  const run = spawnSync(process.execPath, [job.pathname], { cwd, env, encoding: "utf8" });
  const events = readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { run, events, remoteGit: (...args) => git("--git-dir", remote, ...args) };
}

for (const mode of ["success", "manual", "race"]) {
  test(`publishes the final cart and matching snapshot: ${mode}`, t => {
    const { run, events, remoteGit } = fixture(t, mode);
    assert.equal(run.status, 0, run.stderr);
    const plans = JSON.stringify(mode === "manual" ? paths.split("\n")[0] : paths);
    assert.deepEqual(events, mode === "race" ? [plans, plans] : [plans]);
    const cart = remoteGit("show", "HEAD:data/output/latest_cart.json");
    assert.equal(JSON.parse(cart).cartId, mode === "race" ? "abcdef00-2" : "abcdef00-1");
    assert.equal(remoteGit("show", "HEAD:data/output/history/2026-12-23_abcdef00.json"), cart);
    assert.equal(remoteGit("show", "HEAD:data/preferences.json"), "[{}]");
    assert.deepEqual(remoteGit("diff", "--name-only", "HEAD~1", "HEAD").split("\n"), [
      "data/output/history/2026-12-23_abcdef00.json", "data/output/latest_cart.json", "data/preferences.json",
    ]);
  });
}

for (const mode of ["empty", "selection-error", "noop", "failure", "missing", "exhaust"]) {
  test(`leaves remote data unchanged on ${mode}`, t => {
    const { run, events, remoteGit } = fixture(t, mode);
    assert.equal(run.status === 0, mode === "empty", run.stderr);
    const count = mode === "exhaust" ? 3 : ["empty", "selection-error"].includes(mode) ? 0 : 1;
    assert.deepEqual(events, Array(count).fill(JSON.stringify(paths)));
    const baseline = remoteGit("rev-list", "--max-parents=0", "HEAD");
    assert.equal(remoteGit("diff", "--name-only", baseline, "HEAD", "--", "data"), "");
  });
}
