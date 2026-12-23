import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const branch = "production";
const db = "data/preferences.json";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "preferences-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const remote = join(root, "remote.git");
  git(root, "init", "--bare", "-b", branch, remote);
  const seed = join(root, "seed");
  git(root, "init", "-b", branch, seed);
  for (const dir of ["data", "src", "scripts"]) mkdirSync(join(seed, dir));
  for (const file of ["package.json", "src/schema.ts", "src/sync-preferences.ts", "scripts/preferences-job.mjs"]) {
    copyFileSync(resolve(file), join(seed, file));
  }
  writeFileSync(join(seed, db), "[]\n");
  git(seed, "add", ".");
  const commit = () => git(seed, "-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-m", "seed");
  commit();
  git(seed, "push", remote, branch);
  function clone(name) {
    const cwd = join(root, name);
    git(root, "clone", "--quiet", remote, cwd);
    symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "dir");
    writeFileSync(join(cwd, "unrelated"), "do not stage");
    return cwd;
  }
  return { remote, seed, commit, clone };
}

function dispatch(cwd, patches) {
  return run(process.execPath, ["scripts/preferences-job.mjs"], {
    cwd,
    env: { ...process.env, TARGET_BRANCH: branch, PREFERENCE_UPDATES: JSON.stringify(patches) }
  });
}

const read = remote => JSON.parse(git(remote, "show", `HEAD:${db}`));

test("inserts, merges aliases and clears vendor locks without staging other files", async t => {
  const { remote, clone } = fixture(t);
  const cwd = clone("worker");
  await dispatch(cwd, [{ name: "Beans", aliases: ["a"], requiredVendor: "INSTACART", preferredInstacartStore: "Store" }]);
  assert.equal(read(remote)[0].requiredVendor, "INSTACART");
  await dispatch(cwd, [{ name: "Beans", aliases: ["a", "b"], requiredVendor: null, preferredInstacartStore: null }]);
  const [item] = read(remote);
  assert.deepEqual(item.aliases, ["a", "b"]);
  assert.equal(item.requiredVendor, undefined);
  assert.equal(item.preferredInstacartStore, undefined);
  assert.equal(git(remote, "diff", "--name-only", "HEAD~2", "HEAD"), db);
});

test("skips empty arrays, rejects invalid input privately and fails on persistent rejection", async t => {
  const { remote, clone } = fixture(t);
  const cwd = clone("worker");
  const initial = git(remote, "rev-parse", "HEAD");
  await dispatch(cwd, []);
  for (const patches of [undefined, null, [{}], [{ name: "PRIVATE", aliases: false }]]) {
    await assert.rejects(dispatch(cwd, patches), error => error.code !== 0 && !error.stderr.includes("PRIVATE"));
  }
  writeFileSync(join(remote, "hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await assert.rejects(dispatch(cwd, [{ name: "Beans" }]), /rejected/);
  assert.equal(git(remote, "rev-parse", "HEAD"), initial);
});

test("three competing dispatches preserve every item and a concurrent unrelated edit", async t => {
  const { remote, seed, clone, commit } = fixture(t);
  const names = ["Beans", "Corn", "Peas"];
  const workers = names.map(clone);
  writeFileSync(join(seed, "other"), "preserved");
  git(seed, "add", "other");
  commit();
  git(seed, "push", remote, branch);
  await Promise.all(workers.map((cwd, i) => dispatch(cwd, [{ name: names[i] }])));
  assert.deepEqual(read(remote).map(item => item.name), names);
  assert.equal(git(remote, "show", "HEAD:other"), "preserved");
});
