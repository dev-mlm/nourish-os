import type { Issue, Plan } from "../contracts/index.js";
import { safeTool } from "../validation/checks.js";

// Never log free-form messages, ingredient names, instructions or exclusions.
export function diagnostics(plan: Plan, issues: Issue[]) {
  return issues
    .filter((i) => i.severity === "error")
    .map(({ code, path, scope, severity, slotIds, message, conflicts }) => {
      const fields = { code, path, scope, severity, slotIds };
      if (conflicts?.length)
        return {
          ...fields,
          matches: [...new Set(conflicts.map((c) => c.field))],
        };
      const parts = path.split(".");
      const recipe = plan.meals[Number(parts[1])]?.recipe;
      const index = Number(parts[4]);
      if (code === "equipment")
        return {
          ...fields,
          tool: safeTool(message.replace(/^Unavailable equipment: /, "")),
          reason: "unavailable",
        };
      if (code === "lunch-cooking")
        return { ...fields, reason: "requires cooking or cooking equipment" };
      if (code === "calories")
        return {
          ...fields,
          perPerson: recipe?.calories,
          target: plan.week.slots.find((s) => s.id === slotIds[0])?.calories,
        };
      if (parts[3] === "components") {
        const component = recipe?.components[index];
        if (component)
          return {
            ...fields,
            componentId: component.id,
            unit: component.unit,
            yield: component.yield,
            reserved: component.reserved,
            reason:
              code === "source"
                ? message.startsWith("Raw input already")
                  ? "duplicate source"
                  : "missing raw input"
                : "invalid ID, yield or storage",
          };
      }
      if (parts[3] === "lines") {
        const line = recipe?.lines[index];
        if (line?.kind === "PREPARED") {
          const batch = plan.meals
            .flatMap((m) => m.recipe.components)
            .find((c) => c.id === line.componentId);
          const total = plan.meals
            .flatMap((m) => m.recipe.lines)
            .reduce(
              (sum, l) =>
                l.kind === "PREPARED" &&
                l.componentId === line.componentId &&
                l.unit === line.unit
                  ? sum + l.amount
                  : sum,
              0,
            );
          return {
            ...fields,
            componentId: line.componentId,
            amount: line.amount,
            unit: line.unit,
            total,
            reserved: batch?.reserved,
            producerUnit: batch?.unit,
            reason:
              code === "carryover"
                ? slotIds[0] === slotIds[1]
                  ? "self-reference"
                  : "not next day"
                : code,
          };
        }
      }
      return fields;
    });
}

// Count each blocking rule once per slot. A change of rule can still leave
// the same slot unusable (e.g. cooking at lunch becomes a prepared purchase).
export function repairOutcome(before: Issue[], after: Issue[]) {
  function blocking(issues: Issue[]) {
    const rules = new Set<string>();
    const slots = new Set<string>();
    for (const issue of issues) {
      if (issue.severity !== "error") continue;
      if (!issue.slotIds.length) rules.add(issue.code);
      for (const id of issue.slotIds) {
        slots.add(id);
        rules.add(id + ":" + issue.code);
      }
    }
    return { rules, slots };
  }
  const old = blocking(before);
  const next = blocking(after);
  const persistent = [...old.rules].filter((rule) =>
    next.rules.has(rule),
  ).length;
  return {
    persistent,
    cleared: old.rules.size - persistent,
    introduced: next.rules.size - persistent,
    stalled: [...next.slots].filter((id) => old.slots.has(id)),
  };
}
