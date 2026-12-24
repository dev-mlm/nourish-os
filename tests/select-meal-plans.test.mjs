import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../scripts/select-meal-plans.mjs", import.meta.url));
const plans = "data/meal-plans/";
const zero = "0".repeat(40);

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "select-plans-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.org");
  const path = name => join(cwd, name);
  function write(name, content = "test") {
    mkdirSync(dirname(path(name)), { recursive: true });
    writeFileSync(path(name), content);
  }
  function commit() {
    git("add", "data");
    git("commit", "-qm", "fixture", "--no-gpg-sign");
    return git("rev-parse", "HEAD");
  }
  function run(payload, expected) {
    write("event.json", JSON.stringify(payload));
    const result = spawnSync(process.execPath, [cli], {
      cwd, encoding: "utf8",
      env: { ...process.env, GITHUB_EVENT_PATH: path("event.json"),
        GITHUB_EVENT_NAME: payload.inputs ? "workflow_dispatch" : "push" },
    });
    if (expected === null) {
      assert.equal(result.status, 1);
      assert.ok(result.stderr);
      assert.equal(result.stdout, "");
    } else {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, expected.map(file => file + "\n").join(""));
    }
  }
  write(plans + ".gitkeep");
  const base = commit();
  return { base, write, commit, run, path };
}

test("selects the entire range and new branch, including renamed destinations", t => {
  const { base, write, commit, run, path } = fixture(t);
  const a = plans + "A $(test); 'menu'";
  const b = plans + "sub/B";
  write(a);
  write(plans + "old");
  write("data/unrelated");
  const before = commit();
  write(a, "modified");
  mkdirSync(dirname(path(b)));
  renameSync(path(plans + "old"), path(b));
  commit();
  write(plans + "z");
  const after = commit();
  for (const id of [before, base, zero]) run({ before: id, after }, [a, b, plans + "z"]);
  rmSync(path(b));
  run({ before, after }, [a, plans + "z"]);
  run({ before: after, after: commit() }, []);
  run({ before: after, after: zero }, []);
});

test("empty selections succeed, invalid IDs and unavailable history fail", t => {
  const { base, run } = fixture(t);
  run({ before: zero, after: base }, []);
  run({ before: "1".repeat(40), after: base }, null);
  run({ before: base, after: "--help" }, null);
});

test("manual selection requires one exact safe regular file", t => {
  const { write, run, path } = fixture(t);
  const file = plans + "nested/menu 2";
  write(file);
  run({ inputs: { meal_plan: file } }, [file]);
  symlinkSync("nested", path(plans + "link"));
  for (const meal_plan of [undefined, "elsewhere", plans + "../foo", plans + ".gitkeep",
    plans + "missing", plans + "link/menu 2", plans + "nested", file + " ", file + "\n"]) {
    run({ inputs: { meal_plan } }, null);
  }
});

test("unsafe push paths fail before producing any output", t => {
  const { base, write, run, path, commit } = fixture(t);
  write(plans + "a");
  write(plans + "z\nb");
  const after = commit();
  run({ before: base, after }, null);
  symlinkSync("a", path(plans + "link"));
  run({ before: after, after: commit() }, null);
});

test("approved weeks never run again on push, new branch or manual dispatch", t => {
  const {base,write,commit,run}=fixture(t);
  const file=plans+"2026-01-05.json";
  write(file, JSON.stringify({kind:"nourish-week-v1"}));
  write(plans+"bad.json", '{"kind":"nourish-week-v1"');
  write(plans+"manual.md","Dinner");
  const after=commit();
  for(const before of [base,zero])run({before,after},[plans+"manual.md"]);
  run({inputs:{meal_plan:file}},null);
});
