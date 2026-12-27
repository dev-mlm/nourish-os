import {
  digest,
  Plan,
  type Issue,
  type Meal,
  type Ports,
  type Projection,
  type Recipe,
} from "../contracts/index.js";
import { checkInstructions, isPreparedInput, normal } from "./checks.js";

export const projectRequirements: Ports["projectRequirements"] = (plan) => {
  const result: Projection = { purchases: [], pantry: [] };
  for (const { recipe, slotId } of Plan.parse(plan).meals) {
    for (const { kind, ...line } of recipe.lines) {
      if ("componentId" in line) continue;
      const target = kind === "PURCHASE" ? result.purchases : result.pantry;
      target.push({
        ...line,
        slotId,
        recipeId: recipe.id,
        title: recipe.title,
      });
    }
  }
  return result;
};

// The input strings are civil dates. UTC midnight supplies a calendar ordinal, independent of DST.
const gap = (later: string, earlier: string) =>
  (Date.parse(later) - Date.parse(earlier)) / 86400000;
const above = (a: number, b: number) =>
  a - b > Number.EPSILON * Math.max(Math.abs(a), Math.abs(b)) * 8;
type Batch = {
  producer: Meal;
  component: Recipe["components"][number];
  used: number;
  kcal?: number;
};

export const validatePlan: Ports["validatePlan"] = (
  input,
  { config, week, context, evidence, similarityKey },
) => {
  const parsed = Plan.safeParse(input);
  if (!parsed.success)
    return parsed.error.issues.map((i) => ({
      severity: "error",
      code: "schema",
      path: i.path.join(".") || "plan",
      scope: "recipes",
      slotIds: [],
      message: i.message.slice(0, 1000),
    }));
  const { meals } = parsed.data;
  const issues: Issue[] = [];
  function add(
    code: string,
    path: string,
    message: string,
    slotIds: string[],
    scope: Issue["scope"] = "recipes",
    warn = false,
    conflicts?: Issue["conflicts"],
  ) {
    issues.push({
      code,
      ...(conflicts?.length ? { conflicts } : {}),
      path,
      message: message.slice(0, 1000),
      slotIds,
      scope,
      severity: warn ? "warning" : "error",
    });
  }
  const slots = new Map(week.slots.map((s) => [s.id, s]));
  if (
    digest(week) !== digest(parsed.data.week) ||
    slots.size !== week.slots.length
  )
    add(
      "week",
      "week",
      "Schedule does not match the resolved week.",
      [],
      "config",
    );
  for (const id of slots.keys()) {
    if (meals.filter((m) => m.slotId === id).length !== 1)
      add(
        "slot",
        "meals",
        "Expected exactly one scheduled meal.",
        [id],
        "menu",
      );
  }
  const batches = new Map<string, Batch>();
  const versions = new Map<string, string>();
  const dinnerIds = new Map<string, string>();
  const kinds = new Map<string, string>();
  const staples = config.staples.map(normal);
  let cost = 0,
    missingPrice = false,
    missingFreshness = false;
  const rawCalories = new Map<Meal, number>();
  for (const [i, meal] of meals.entries()) {
    const { slotId, recipe: r } = meal;
    const base = "meals." + i + ".recipe.";
    const slot = slots.get(slotId);
    if (!slot) {
      add(
        "unexpected",
        "meals." + i + ".slotId",
        "Unscheduled meal.",
        [slotId],
        "menu",
      );
      continue;
    }
    const version = r.id + "@" + r.version;
    if (versions.has(version) && versions.get(version) !== digest(r))
      add(
        "version",
        base + "version",
        "Recipe version has conflicting content.",
        [slotId],
      );
    versions.set(version, digest(r));
    const key = similarityKey(r);
    const values = { id: r.id, title: normal(r.title), key };
    const fields = ["id", "title", "key"] as const;
    if (slot.meal === "dinner") {
      const duplicates: NonNullable<Issue["conflicts"]> = [];
      for (const field of fields) {
        const token = field + ":" + values[field];
        const source = dinnerIds.get(token);
        if (source) duplicates.push({ field, source });
        else dinnerIds.set(token, slotId);
      }
      if (duplicates.length)
        add(
          "dinner",
          base + "title",
          "Dinners must be distinct.",
          [slotId],
          "menu",
          false,
          duplicates,
        );
    }
    const matches: NonNullable<Issue["conflicts"]> = [];
    context.history.forEach((h, source) => {
      const prior = { id: h.recipeId, title: normal(h.title), key: h.key };
      for (const field of fields)
        if (prior[field] === values[field]) matches.push({ field, source });
    });
    if (
      matches.length &&
      !context.favorites.some((f) => digest(f) === digest(r))
    )
      add(
        "cooldown",
        base + "id",
        "Similar meal in week of " +
          context.history[Number(matches[0].source)].start,
        [slotId],
        "menu",
        false,
        matches,
      );
    if (r.people !== config.people || r.servings < r.people)
      add(
        "servings",
        base + "servings",
        "Yield must cover the configured household.",
        [slotId],
      );
    if (
      above(
        Math.abs(r.calories - slot.calories),
        slot.calories * config.tolerance,
      )
    )
      add(
        "calories",
        base + "calories",
        "Per-person estimate outside tolerance.",
        [slotId],
      );
    if (
      r.activeMinutes > r.totalMinutes ||
      r.activeMinutes > config.activeMinutes ||
      r.totalMinutes > config.totalMinutes
    )
      add(
        "time",
        base + "totalMinutes",
        "Check active and elapsed time limits.",
        [slotId],
      );
    const raw = new Map<string, number>();
    let kcal = 0;
    for (const [j, line] of r.lines.entries()) {
      if (line.kind === "PREPARED") continue;
      const path = base + "lines." + j;
      const name = normal(line.name);
      if (isPreparedInput(line.name, line.display))
        add(
          "prepared_input",
          path,
          "Use measured raw inputs with cooking steps or a supplied PREPARED allocation. Change the dish if neither is feasible.",
          [slotId],
        );
      if (
        (line.kind === "PANTRY") !== staples.includes(name) ||
        (kinds.has(name) && kinds.get(name) !== line.kind)
      )
        add(
          "classification",
          path,
          "Use PANTRY only for configured staples and PURCHASE for all other raw inputs.",
          [slotId],
        );
      kinds.set(name, line.kind);
      const fact = evidence.find(
        (e) => normal(e.name) === name && e.unit === line.unit,
      );
      const amountKcal = line.amount * (fact?.kcalPerUnit ?? NaN);
      raw.set(name, (raw.get(name) ?? 0) + amountKcal);
      kcal += amountKcal;
      if (line.kind === "PURCHASE") {
        if (fact?.usdPerUnit == null) missingPrice = true;
        else cost += line.amount * fact.usdPerUnit;
        if (fact?.freshDays == null) missingFreshness = true;
        else if (gap(slot.date, week.shopping) > fact.freshDays)
          add(
            "freshness",
            path,
            "Beyond estimated freshness window per " + fact.source,
            [slotId],
            "components",
            true,
          );
      }
    }
    const allocated = new Set<string>();
    for (const [j, c] of r.components.entries()) {
      const path = base + "components." + j;
      if (batches.has(c.id) || c.reserved > c.yield || !r.storage.trim())
        add(
          "batch",
          path,
          "Require unique component, measured reservation within yield and storage instructions.",
          [slotId],
          "components",
        );
      let batchKcal = 0;
      for (const [sourceIndex, rawName] of c.rawNames.map(normal).entries()) {
        if (!raw.has(rawName) || allocated.has(rawName))
          add(
            "source",
            path + ".rawNames." + sourceIndex,
            !raw.has(rawName)
              ? "Component source missing from measured raw lines."
              : "Raw input already allocated to a component.",
            [slotId],
            "components",
          );
        allocated.add(rawName);
        batchKcal += raw.get(rawName) ?? NaN;
      }
      batches.set(c.id, {
        producer: meal,
        component: c,
        used: 0,
        kcal: batchKcal,
      });
      kcal -= batchKcal * (c.reserved / c.yield);
    }
    rawCalories.set(meal, kcal);
  }

  for (const [i, meal] of meals.entries()) {
    const { slotId, recipe: r } = meal;
    const slot = slots.get(slotId);
    if (!slot) continue;
    const base = "meals." + i + ".recipe.";
    const preparedNames: string[] = [];
    let kcal = rawCalories.get(meal) ?? NaN;
    for (const [j, line] of r.lines.entries()) {
      if (line.kind !== "PREPARED") continue;
      const batch = batches.get(line.componentId);
      const path = base + "lines." + j;
      if (!batch) {
        add(
          "producer",
          path,
          "Missing producer for prepared ingredient.",
          [slotId],
          "components",
        );
        kcal = NaN;
        continue;
      }
      const { component: c, producer } = batch;
      const affected = [producer.slotId, slotId];
      preparedNames.push(c.name, ...c.rawNames);
      // Strict one-day edges also preclude every directed cycle.
      if (gap(slot.date, slots.get(producer.slotId)!.date) !== 1)
        add(
          "carryover",
          path,
          producer.slotId === slotId
            ? "A meal cannot consume its own reservation."
            : "Only the following calendar day may consume a reservation.",
          affected,
          "components",
        );
      if (line.unit !== c.unit) {
        add(
          "unit",
          path,
          "Use the producer's canonical unit.",
          affected,
          "components",
        );
        kcal = NaN;
        continue;
      }
      batch.used += line.amount;
      if (above(batch.used, c.reserved))
        add(
          "overdrawn",
          path,
          "Consumers exceed reserved amount.",
          affected,
          "components",
        );
      kcal += (batch.kcal ?? NaN) * (line.amount / c.yield);
    }
    checkInstructions(
      r,
      config,
      slot.meal === "lunch",
      preparedNames,
      (code, field, message, warn) =>
        add(code, base + field, message, [slotId], "recipes", warn),
    );
    // Component raw inputs account for the whole batch, including all extra portions.
    const independent = kcal / (r.components.length ? r.people : r.servings);
    if (!Number.isFinite(independent))
      add(
        "nutrition-unknown",
        base + "calories",
        "Incomplete ingredient evidence. Treat recipe calories as an unverified estimate.",
        [slotId],
        "recipes",
        true,
      );
    else {
      const outside = above(
        Math.abs(independent - slot.calories),
        slot.calories * config.tolerance,
      );
      add(
        outside ? "nutrition-target" : "nutrition-estimate",
        base + "calories",
        "Ingredient estimate: " +
          independent.toFixed(1) +
          " kcal/person. Recipe estimate: " +
          r.calories +
          ".",
        [slotId],
        "recipes",
        !outside,
      );
    }
  }
  for (const { component, used, producer } of batches.values()) {
    if (above(component.reserved, used))
      add(
        "waste",
        "meals." + meals.indexOf(producer) + ".recipe.components",
        "Unused reservation for " + component.name,
        [producer.slotId],
        "components",
        true,
      );
  }
  if (missingFreshness)
    add(
      "freshness-unknown",
      "meals",
      "Some freshness windows unavailable. Review shopping and storage dates.",
      [],
      "components",
      true,
    );
  if (missingPrice)
    add(
      "price-unknown",
      "meals",
      "Incomplete pricing. Grocery budget cannot be verified.",
      [],
      "components",
      true,
    );
  if (!missingPrice || (config.groceryUSD !== null && cost > config.groceryUSD))
    add(
      config.groceryUSD !== null && cost > config.groceryUSD
        ? "budget"
        : "price",
      "meals",
      "Estimated ingredient cost before package rounding: USD " +
        cost.toFixed(2) +
        (missingPrice ? " (partial)." : "."),
      [],
      "components",
      true,
    );
  return issues;
};
