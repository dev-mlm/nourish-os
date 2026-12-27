import { z } from "zod";
import {
  Meal,
  type Recipe,
  type Issue,
  RecipeContent,
  RawLine,
  digest,
  type Coordination,
  type Week,
  type Line,
  type Config,
} from "../contracts/index.js";

// Only the planner writes the ingredient graph. A model can supply additional
// raw ingredients, including none for a lunch assembled entirely from leftovers.
export const DraftMeal = Meal.extend({
  recipe: RecipeContent.omit({ components: true }).extend({
    lines: z.array(RawLine),
  }),
});
type Raw = z.infer<typeof RawLine>;
type Prepared = Extract<Line, { kind: "PREPARED" }>;
type Allocation = {
  components: Recipe["components"];
  inputs: Raw[];
  prepared: Prepared[];
};
export type Schedule = Map<string, Allocation>;

export class AllocationError extends Error {
  constructor(
    readonly reason: string,
    readonly slotId: string,
    readonly componentId?: string,
    readonly details?: {
      consumer?: string;
      allocated?: number;
      yield?: number;
      unit?: string;
    },
  ) {
    super("Invalid ingredient allocation");
  }
}
const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
function classify(line: Raw, config: Config): Raw {
  const kind = config.staples.some((s) => key(s) === key(line.name))
    ? "PANTRY"
    : "PURCHASE";
  return { ...line, kind };
}
// Dates are local calendar labels, so a DST change cannot change adjacency.
export function eligibleConsumers(week: Week) {
  const dates = new Map<string, string[]>();
  for (const slot of week.slots) {
    if (!dates.has(slot.date)) dates.set(slot.date, []);
    dates.get(slot.date)!.push(slot.id);
  }
  return Object.fromEntries(
    week.slots.map((slot) => {
      const next = new Date(Date.parse(slot.date) + 86400000)
        .toISOString()
        .slice(0, 10);
      return [slot.id, dates.get(next) ?? []];
    }),
  );
}
export function scheduleReuse(
  week: Week,
  config: Config,
  notes: Coordination,
  fixed: Meal[],
): Schedule {
  const allowed = eligibleConsumers(week);
  const schedule: Schedule = new Map(
    week.slots.map((s) => [s.id, { inputs: [], components: [], prepared: [] }]),
  );
  const ids = new Set<string>();
  for (const { slotId, reservations } of notes) {
    const producer = schedule.get(slotId)!;
    const allocated = new Set<string>();
    for (const { inputs, consumers, ...component } of reservations) {
      const { id, unit } = component;
      if (ids.has(id))
        throw new AllocationError("duplicate-component", slotId, id);
      ids.add(id);
      const rawNames: string[] = [];
      for (const line of inputs) {
        if (allocated.has(key(line.name)))
          throw new AllocationError("duplicate-source", slotId, id);
        allocated.add(key(line.name));
        rawNames.push(line.name);
        producer.inputs.push(classify(line, config));
      }
      const seen = new Set<string>();
      let reserved = 0;
      for (const consumer of consumers) {
        const target = consumer.slotId;
        if (!allowed[slotId].includes(target))
          throw new AllocationError(
            slotId === target ? "self-reference" : "next-calendar-day-required",
            slotId,
            id,
            { consumer: target },
          );
        if (seen.has(target))
          throw new AllocationError("duplicate-consumer", target, id);
        seen.add(target);
        reserved += consumer.amount;
        schedule.get(target)!.prepared.push({
          kind: "PREPARED",
          componentId: id,
          unit,
          amount: consumer.amount,
          display: consumer.amount + " " + unit.toLowerCase().replace("_", " "),
        });
      }
      if (
        !Number.isFinite(reserved) ||
        (reserved > component.yield &&
          reserved - component.yield > Number.EPSILON * reserved * 8)
      )
        throw new AllocationError("allocations-exceed-yield", slotId, id, {
          allocated: reserved,
          yield: component.yield,
          unit,
        });
      producer.components.push({
        ...component,
        rawNames,
        reserved: Math.min(component.yield, reserved),
      });
    }
  }
  // A favorite is immutable. Reject any coordination which would change it.
  for (const { slotId, recipe } of fixed) {
    const a = schedule.get(slotId)!;
    const amounts = (lines: Line[]) =>
      lines
        .filter((l) => l.kind === "PREPARED")
        .map(({ componentId, amount, unit }) => ({
          componentId,
          amount,
          unit,
        }));
    if (
      digest(recipe.components) !== digest(a.components) ||
      digest(amounts(recipe.lines)) !== digest(amounts(a.prepared)) ||
      a.inputs.some(
        (raw) => !recipe.lines.some((l) => digest(l) === digest(raw)),
      )
    )
      throw new AllocationError("favorite-mismatch", slotId);
  }
  return schedule;
}

export function assemble(
  draft: z.infer<typeof DraftMeal>,
  schedule: Schedule,
  config: Config,
): { slotId: string; recipe: RecipeContent } {
  const { slotId, recipe } = draft;
  const { prepared, inputs, components } = schedule.get(slotId)!;
  const extras: Raw[] = [];
  for (const line of recipe.lines) {
    const raw = classify(line, config);
    const fixed = inputs.find((i) => key(i.name) === key(raw.name));
    if (!fixed) extras.push(raw);
    else if (digest(raw) !== digest(fixed))
      throw new AllocationError("conflicting-raw-amount", slotId);
    // An exact echo of an already measured input is counted once.
  }
  const lines = [...prepared, ...inputs, ...extras];
  if (!lines.length) throw new AllocationError("missing-ingredients", slotId);
  return { slotId, recipe: { ...recipe, lines, components } };
}

// For repair, preserve links exactly. Rebuild a broken allocation as independent
// meals only when both ends are being rewritten, never by guessing quantities.
export function repairSchedule(meals: Meal[], errors: Issue[]): Schedule {
  const reset = new Set<string>();
  const invalidInputs = new Set<string>();
  const broken = new Set<string>();
  for (const issue of errors) {
    if (issue.code === "prepared_input") invalidInputs.add(issue.path);
    if (!accounting.has(issue.code) && issue.code !== "excluded") continue;
    // An accounting error can name both ends of a link. Use its indexed
    // path to avoid dropping unrelated batches produced by either meal.
    const parts = issue.path?.split(".");
    const recipe = parts && meals[Number(parts[1])]?.recipe;
    const line = recipe?.lines[Number(parts?.[4])];
    const id =
      parts?.[3] === "components"
        ? recipe?.components[Number(parts[4])]?.id
        : parts?.[3] === "lines" && line?.kind === "PREPARED"
          ? line.componentId
          : undefined;
    if (id) broken.add(id);
    else for (const slot of issue.slotIds) reset.add(slot);
  }
  const removed = new Set(
    meals.flatMap(({ slotId, recipe }, i) => {
      if (reset.has(slotId)) return recipe.components.map((c) => c.id);
      // A fixed batch would reinsert its invalid input on every repair.
      // Release only the affected component and its downstream portions.
      const invalidNames = new Set(
        recipe.lines.flatMap((line, j) =>
          line.kind !== "PREPARED" &&
          invalidInputs.has(`meals.${i}.recipe.lines.${j}`)
            ? [key(line.name)]
            : [],
        ),
      );
      return recipe.components
        .filter(
          (c) =>
            broken.has(c.id) ||
            c.rawNames.some((name) => invalidNames.has(key(name))),
        )
        .map((c) => c.id);
    }),
  );
  return new Map(
    meals.map(({ slotId, recipe }) => {
      const components = recipe.components.filter((c) => !removed.has(c.id));
      const names = new Set(components.flatMap((c) => c.rawNames.map(key)));
      const inputs = recipe.lines.filter(
        (l): l is Raw => l.kind !== "PREPARED" && names.has(key(l.name)),
      );
      const prepared = recipe.lines.filter(
        (l): l is Prepared =>
          l.kind === "PREPARED" &&
          !broken.has(l.componentId) &&
          !removed.has(l.componentId) &&
          (!reset.has(slotId) ||
            meals.some((m) =>
              m.recipe.components.some((c) => c.id === l.componentId),
            )),
      );
      return [slotId, { components, inputs, prepared }];
    }),
  );
}

export const guidance: Record<string, string> = {
  cooldown:
    "Replace the dish with a new title and different ingredients or method. Avoid all recent titles and signatures. Renaming or resizing is insufficient.",
  dinner:
    "Replace the later dinner with a distinct dish. Check titles, ingredients and methods against all other dinners, including replacements in this batch.",
  calories:
    "Adjust portion sizes and measured raw quantities to meet the per-person kcal target. Never report the household total.",
  "nutrition-target":
    "Rebalance measured portions using the ingredient evidence.",
  equipment:
    "Use only available appliances and cookware. Omit basic utensils from equipment.",
  "lunch-cooking":
    "Rewrite as cold assembly from ready-to-eat ingredients, without any cooking.",
  reheat: "Use cold assembly without heating.",
  assembly: "Provide concise ready-to-eat lunch assembly instructions.",
  prepared_input:
    "Remove the prepared shopping line. Use an existing supplied allocation, or measure raw inputs and add cooking and cooling steps where allowed. For lunch without a matching allocation choose a different cold assembly. Never invent links or just rename quantities. Update units, timing and nutrition.",
  classification: "Use PANTRY only for configured staples.",
  excluded:
    "Replace excluded ingredients throughout all lines and instructions.",
  time: "Reduce both active and elapsed time to the configured limits.",
  servings: "Cover all diners and any additional scheduled portions.",
};
export const accounting = new Set([
  "source",
  "producer",
  "batch",
  "overdrawn",
  "carryover",
  "unit",
  "self-reference",
]);
