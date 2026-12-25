import { mkdtempSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withDiagnostics } from "../../../src/meal-planner/trace.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { plan, week, config, context } from "../fixtures/index.mjs";
import { diagnostics } from "../../../src/meal-planner/integration/diagnostics.ts";
import { validatePlan } from "../../../src/meal-planner/validation/index.ts";
test("logs rejected equipment, component quantities and self references without household prose", () => {
  const bad = structuredClone(plan);
  const dinner = bad.meals[0].recipe;
  dinner.equipment = ["blender", "private custom tool"];
  dinner.lines.unshift(bad.meals[1].recipe.lines[0]);
  dinner.components[0].rawNames = ["secret missing input"];
  const issues = validatePlan(bad, {
    week,
    config: { ...config, dislikes: ["chicken"] },
    context,
    evidence: [],
    similarityKey: (r) => r.id,
  });
  const report = diagnostics(bad, issues);
  assert.ok(report.some((i) => i.tool === "blender"));
  assert.ok(report.some((i) => i.reason === "missing raw input"));
  assert.ok(report.some((i) => i.reason === "self-reference"));
  const exhausted = report.find((i) => i.code === "overdrawn");
  assert.equal(exhausted.componentId, "extra");
  assert.equal(exhausted.total, 440);
  assert.equal(exhausted.reserved, 220);
  assert.doesNotMatch(JSON.stringify(report), /private|chicken|secret|skillet/);
});

test("only opted-in failures write reports and the original error survives write failure", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "planner-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const error = Object.assign(new Error("private payload API_KEY"), {
    status: 429,
  });
  const fail = async () => {
    throw error;
  };
  await assert.rejects(
    withDiagnostics(undefined, "tick", fail),
    (e) => e === error,
  );
  assert.equal(await withDiagnostics(dir, "tick", async () => 42), 42);
  assert.deepEqual(readdirSync(dir), []);
  await assert.rejects(withDiagnostics(dir, "tick", fail), (e) => e === error);
  const raw = readFileSync(join(dir, "planner-diagnostics.json"), "utf8");
  assert.equal(JSON.parse(raw).failure.httpStatus, 429);
  assert.doesNotMatch(raw, /private|payload|API_KEY/);
  const warn = t.mock.method(console, "warn", () => {});
  await assert.rejects(withDiagnostics(dir, "tick", fail), (e) => e === error);
  assert.equal(warn.mock.callCount(), 1);
});
