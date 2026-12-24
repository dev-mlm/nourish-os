import {
  Context,
  Feedback,
  digest,
  type Config,
  type Memory,
  type Plan,
  type Recipe,
} from "../contracts/index.js";

function normalize(text: string) {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// This is evidence of similarity, not identity. Component IDs are local to
// producers and prepared display strings may contain changing quantities.
export function similarityKey(recipe: Recipe): string {
  const names = recipe.lines.flatMap((line) =>
    line.kind === "PURCHASE" ? [normalize(line.name)] : [],
  );
  if (!names.length) {
    for (const line of recipe.lines) {
      names.push(
        normalize(
          line.kind === "PREPARED"
            ? line.display.replace(/[0-9.]+/g, "")
            : line.name,
        ),
      );
    }
  }
  const signature = [
    normalize(recipe.cuisine),
    normalize(recipe.method),
    ...new Set(names.sort()),
  ].join("|");
  return signature.length <= 1000
    ? signature
    : signature.slice(0, 930) + "|" + digest(signature);
}

export function reduceFeedback(
  memory: Memory,
  event: Feedback,
  plan: Plan,
): Memory {
  const feedback = Feedback.parse(event);
  const previous = memory.feedback.find(
    (entry) => entry.eventId === feedback.eventId,
  );
  if (previous) {
    if (digest(previous) !== digest(feedback))
      throw Error("Conflicting feedback event ID");
    return memory;
  }
  const meal = plan.meals.find((m) => m.slotId === feedback.slotId);
  if (
    !meal ||
    feedback.planId !== plan.id ||
    feedback.revision !== plan.revision ||
    feedback.digest !== digest(plan)
  ) {
    throw Error("Feedback does not match the reviewed plan and slot");
  }
  let favorites = memory.favorites;
  if (feedback.favorite !== undefined) {
    // Explicit changes follow accepted event order. A single active version
    // per ID keeps menu selection unambiguous. Approved plans retain originals.
    const { recipe } = meal;
    const saved = favorites.find((r) => r.id === recipe.id);
    if (saved?.version === recipe.version && digest(saved) !== digest(recipe)) {
      throw Error("Recipe changed without a new version");
    }
    favorites = favorites.filter((r) => r.id !== recipe.id);
    if (feedback.favorite) favorites = [...favorites, structuredClone(recipe)];
  }
  return { favorites, feedback: [...memory.feedback, feedback] };
}

type Reports = { recipe: Recipe; events: Feedback[] };

function summarize({ recipe, events }: Reports) {
  const ratings = events.flatMap((e) =>
    e.rating === undefined ? [] : [e.rating],
  );
  const mixed = ratings.some((r) => r <= 2) && ratings.some((r) => r >= 4);
  const unique = (values: string[]) =>
    [...new Set(values)].slice(0, 3).map((s) => s.slice(0, 50));
  const substitutions = unique(
    events.flatMap(
      (e) => e.substitutions?.map((p) => p.from + " → " + p.to) ?? [],
    ),
  );
  const unused = unique(events.flatMap((e) => e.unused ?? []));
  const notes = events.find((e) => e.notes)?.notes?.slice(0, 120);
  const summary = [
    "Household reports for " +
      recipe.title.slice(0, 70) +
      " (" +
      recipe.id +
      ")",
    "count=" + events.length,
    "latest=" + events[0].at.slice(0, 20),
    "source=" + events[0].eventId,
    ratings.length &&
      "ratings 1–5=" +
        ratings.slice(0, 8).join(",") +
        " confidence=" +
        (mixed ? "mixed" : ratings.length >= 3 ? "moderate" : "low"),
    substitutions.length && "reported swaps=" + substitutions.join(", "),
    unused.length && "unused=" + unused.join(", "),
    notes && "reported note=" + notes,
  ];
  return summary.filter(Boolean).join("; ").slice(0, 1000);
}

// Only the publication layer knows which plans were accepted. Never pass
// drafts here. History indicates planned meals, not reported consumption.
export function buildContext(
  config: Config,
  start: string,
  approved: Plan[],
  memory: Memory,
): Context {
  const cutoff = new Date(
    Date.parse(start) - config.historyWeeks * 7 * 86400000,
  )
    .toISOString()
    .slice(0, 10);
  const latest = new Map<string, Plan>();
  for (const plan of approved) {
    const day = plan.week.start;
    if (day >= start) continue;
    const old = latest.get(day);
    if (!old || plan.revision > old.revision) latest.set(day, plan);
  }
  const history: Context["history"] = [];
  const reports = new Map<string, Reports>();
  const byPlan = new Map<string, Plan>();
  for (const plan of [...latest.values()].sort((a, b) =>
    b.week.start.localeCompare(a.week.start),
  )) {
    byPlan.set(plan.id, plan);
    if (plan.week.start < cutoff) continue;
    const seen = new Set<string>();
    for (const { recipe, slotId } of plan.meals) {
      const slot = plan.week.slots.find((s) => s.id === slotId);
      if (!slot || slot.date >= start) continue;
      const key = similarityKey(recipe);
      const identity = recipe.id + ":" + key;
      if (seen.has(identity)) continue;
      seen.add(identity);
      history.push({
        start: plan.week.start,
        recipeId: recipe.id,
        title: recipe.title,
        key,
      });
    }
  }
  const hashes = new Map<string, string>();
  for (const event of memory.feedback.toSorted(
    (a, b) => Date.parse(b.at) - Date.parse(a.at),
  )) {
    const plan = byPlan.get(event.planId);
    if (!plan || plan.revision !== event.revision) continue;
    if (!hashes.has(plan.id)) hashes.set(plan.id, digest(plan));
    if (hashes.get(plan.id) !== event.digest) continue;
    const meal = plan.meals.find((m) => m.slotId === event.slotId);
    if (
      !meal ||
      !plan.week.slots.some((s) => s.id === event.slotId && s.date < start)
    )
      continue;
    const recipe = meal.recipe;
    if (!reports.has(recipe.id)) reports.set(recipe.id, { recipe, events: [] });
    reports.get(recipe.id)!.events.push(event);
  }
  return Context.parse({
    history,
    favorites: memory.favorites,
    signals: [...reports.values()].slice(0, 16).map(summarize),
  });
}
