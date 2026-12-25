import type { Issue, Plan } from "../contracts/index.js";
import { safeTool } from "../validation/checks.js";

// Never log free-form messages, ingredient names, instructions or exclusions.
export function diagnostics(plan: Plan, issues: Issue[]) {
  return issues
    .filter((i) => i.severity === "error")
    .map(({ code, path, scope, severity, slotIds, message }) => {
      const fields = { code, path, scope, severity, slotIds };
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
