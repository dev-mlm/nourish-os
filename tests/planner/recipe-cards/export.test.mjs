import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { digest } from "../../../src/meal-planner/contracts/index.ts";
import { transition } from "../../../src/meal-planner/review/index.ts";
import { exportWeek } from "../../../src/recipe-cards/export.ts";
import { approve, plan, review, week } from "../fixtures/index.mjs";
import { plannerRemote } from "./remote.mjs";

const cli = fileURLToPath(new URL("../../../scripts/recipe-cards.mjs", import.meta.url));
const run = (...args) => execFileSync(process.execPath,
  ["--import", import.meta.resolve("tsx"), cli, ...args], { encoding: "utf8", stdio: "pipe" });
const root = join("data", "recipe-cards", week.start);
const stage = join(root, ".staging");

function approved(revision = 1, id = week.slots[0].id) {
  const candidate = {
    ...plan, revision,
    week: { ...week, slots: [{ ...week.slots[0], id }] },
    meals: [{ ...plan.meals[0], slotId: id }],
  };
  return transition({ ...review, plan: candidate }, {
    ...approve, revision, digest: digest(candidate),
  }, new Date(week.trigger));
}

test("invalid input and drafts cannot create output", async (t) => {
  const { save, commit } = plannerRemote(t);
  save(review);
  commit();
  assert.throws(() => run("--week", week.start, "--force"), /Usage/);
  await assert.rejects(exportWeek("2026-02-30"), /YYYY/);
  await assert.rejects(exportWeek(week.start), /approval/);
  save(approved(1, "Weekly-Recipes"));
  commit();
  await assert.rejects(exportWeek(week.start), /Conflicting/);
  assert.ok(!existsSync(root));
});

test("concurrent exports share one verified set and retries repair it", async (t) => {
  const { save, commit } = plannerRemote(t);
  const row = approved();
  save(row);
  commit();
  // Exit without closing the transaction or cleaning up partial files.
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    import { mkdirSync, writeFileSync } from "node:fs";
    mkdirSync("${stage}", { recursive: true });
    const db = new DatabaseSync("${root}/.export.sqlite");
    db.exec("BEGIN IMMEDIATE");
    writeFileSync("${stage}/partial.pdf", "interrupted");
    process.exit(0);
  `]);
  const launch = t.mock.method(chromium, "launch");
  const results = await Promise.all([exportWeek(week.start), exportWeek(week.start)]);
  assert.equal(launch.mock.callCount(), 1);
  assert.deepEqual(results.map((r) => r.reused).sort(), [false, true]);
  const { directory } = results[0];
  assert.equal(results[1].directory, directory);
  assert.ok(!existsSync(stage));
  const manifestPath = join(directory, "manifest.json");
  const slot = week.slots[0].id;
  function verify() {
    const m = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.equal(directory, join(root, row.approval.digest, m.rendererVersion));
    assert.equal(m.planId, plan.id);
    assert.equal(m.revision, 1);
    assert.equal(m.digest, row.approval.digest);
    assert.match(m.templateVersion, /^[a-f0-9]{64}$/);
    assert.deepEqual(m.slots, [slot]);
    for (const name of ["weekly-recipes.pdf", slot + ".pdf"]) {
      const bytes = readFileSync(join(directory, name));
      assert.equal(m.checksums[name], createHash("sha256").update(bytes).digest("hex"));
    }
  }
  verify();
  assert.match(run("--week", week.start), /Verified existing export/);
  for (const damage of [
    () => rmSync(join(directory, slot + ".pdf")),
    () => writeFileSync(join(directory, "weekly-recipes.pdf"), "%PDF-corrupt"),
    () => writeFileSync(manifestPath, "{"),
  ]) {
    damage();
    assert.equal((await exportWeek(week.start)).reused, false);
    verify();
  }
  save(review);
  commit();
  await assert.rejects(exportWeek(week.start), /approval/);
  verify();
});

test("mid-render revision changes discard staging and preserve prior sets", async (t) => {
  const { save, commit } = plannerRemote(t);
  save(approved());
  commit();
  const prior = await exportWeek(week.start);
  const file = join(prior.directory, "weekly-recipes.pdf");
  const original = readFileSync(file);
  const next = approved(2);
  save(next);
  commit();
  const launch = chromium.launch.bind(chromium);
  t.mock.method(chromium, "launch", async () => {
    const browser = await launch();
    save(approved(3));
    commit();
    return browser;
  });
  await assert.rejects(exportWeek(week.start), /changed during export/);
  assert.ok(!existsSync(stage));
  assert.ok(!existsSync(join(root, next.approval.digest, basename(prior.directory))));
  assert.deepEqual(readFileSync(file), original);
});
