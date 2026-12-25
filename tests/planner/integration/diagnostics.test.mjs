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
