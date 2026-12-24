import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { checkout } from "../../../src/meal-planner/integration/store.ts";
import { approve, plan, config, review } from "../fixtures/index.mjs";
import { run, root } from "../../../src/meal-planner/integration/index.ts";
import { ports } from "../../../src/meal-planner/integration/ports.ts";

test("disposable default branch, competing edits and recovery from durable approval", (t) => {
  const original = process.cwd(),
    dir = mkdtempSync(join(tmpdir(), "week-"));
  t.after(() => {
    process.chdir(original);
    rmSync(dir, { recursive: true, force: true });
  });
  const git = (...args) =>
    execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  process.chdir(dir);
  git("init", "--bare", "-b", "main", "remote.git");
  git("clone", "remote.git", "a");
  process.chdir("a");
  mkdirSync(root, { recursive: true });
  const write = (path, value) => writeFileSync(path, JSON.stringify(value));
  write(root + "config.json", config);
  write(root + "state.json", {
    version: 1,
    reviews: [{ ...review, approval: approve, events: [approve] }],
    completed: [],
    memory: { favorites: [], feedback: [] },
  });
  git("add", "data");
  git(
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-m",
    "seed",
  );
  git("push", "origin", "main");
  const cli = resolve(original, "scripts/planner.mjs");
  const loader = import.meta.resolve("tsx");
  const dry = execFileSync(
    process.execPath,
    ["--import", loader, cli, "dry-run"],
    { encoding: "utf8" },
  );
  assert.match(dry, /due/);
  const a = checkout("main");
  git("clone", "../remote.git", "../b");
  process.chdir("../b");
  checkout("main").publish({ "data/preferences.json": [] });
  process.chdir("../a");
  assert.throws(() => a.publish({ "data/preferences.json": [{}] }), /changed/);
  git("pull", "--ff-only");
  const rt = {
    ...checkout("main"),
    now: () => new Date(plan.generatedAt),
    model() {
      throw Error("unexpected model");
    },
  };
  return run(rt, ports, "recover").then((result) => {
    assert.equal(result, "published");
    const files = git("diff", "--name-only", "HEAD~", "HEAD").split("\n");
    assert.equal(
      files.filter((f) => f.startsWith("data/output/history/")).length,
      1,
    );
    assert.ok(files.includes("data/meal-plans/" + plan.week.start + ".json"));
    assert.equal(git("rev-parse", "HEAD"), git("rev-parse", "origin/main"));
    assert.equal(git("status", "--porcelain"), "");
  });
});
