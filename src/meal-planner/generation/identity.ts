import {
  digest,
  type Issue,
  type Recipe,
  type RecipeContent,
  type RecipeVersion,
  type Input,
  type Meal,
  type Menu,
  type Week,
} from "../contracts/index.js";
import type { Schedule } from "./reuse.js";

export function contentOf({ id, version, ...content }: Recipe): RecipeContent {
  return content;
}

// A fingerprint represents the exact assembled recipe, including quantities,
// preparation and carryover. Slot, week and approval metadata are external.
export class RecipeCatalog {
  private readonly versions = new Map<string, RecipeVersion>();
  private readonly byContent = new Map<string, RecipeVersion>();
  private readonly highest = new Map<string, number>();
  private readonly favoriteIds = new Set<string>();

  constructor(
    records: readonly RecipeVersion[] = [],
    favorites: Recipe[] = [],
    meals: Meal[] = [],
  ) {
    for (const recipe of favorites) {
      this.favoriteIds.add(recipe.id);
      this.remember(recipe);
    }
    for (const entry of records) this.record(entry);
    for (const { recipe } of meals) this.remember(recipe);
  }

  private record(entry: RecipeVersion) {
    const { id, version, fingerprint } = entry;
    const key = id + "/" + version;
    const saved = this.versions.get(key);
    if (saved && saved.fingerprint !== fingerprint)
      throw Error("Conflicting recipe version");
    this.versions.set(key, entry);
    if (!this.byContent.has(fingerprint))
      this.byContent.set(fingerprint, entry);
    this.highest.set(id, Math.max(version, this.highest.get(id) ?? 0));
  }

  remember(recipe: Recipe) {
    this.record({
      id: recipe.id,
      version: recipe.version,
      fingerprint: digest(contentOf(recipe)),
    });
  }

  snapshot() {
    return [...this.versions.values()];
  }

  identify(content: RecipeContent, prior?: Recipe): Recipe {
    const fingerprint = digest(content);
    if (prior && digest(contentOf(prior)) === fingerprint) return prior;
    const existing = this.byContent.get(fingerprint);
    if (existing)
      return { ...content, id: existing.id, version: existing.version };

    // Repairs advance a lineage. Replacements, variants and adaptations of
    // fixed favorites start a separate one. Never overwrite a saved version.
    const id =
      prior && !this.favoriteIds.has(prior.id)
        ? prior.id
        : "recipe-" + fingerprint;
    const version = (this.highest.get(id) ?? 0) + 1;
    this.record({ id, version, fingerprint });
    return { ...content, id, version };
  }
}

export function catalog(input: Input, meals: Meal[] = []) {
  return new RecipeCatalog(
    input.recipeVersions,
    input.context.favorites,
    meals,
  );
}

const normalize = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

// Match deliberate menu repeats conservatively. Prepared links are slot-bound,
// even when the titles, calorie targets and ingredient names match.
export function repeats(week: Week, menu: Menu, schedule?: Schedule) {
  const entries = new Map(menu.map((entry) => [entry.slotId, entry]));
  const first = new Map<string, string>();
  const copies = new Map<string, string>();
  for (const slot of week.slots) {
    const entry = entries.get(slot.id);
    const links = schedule?.get(slot.id);
    if (
      !entry ||
      entry.favoriteId ||
      (slot.meal !== "breakfast" && slot.meal !== "snack") ||
      links?.components.length ||
      links?.prepared.length
    )
      continue;
    const key = digest([
      slot.meal,
      slot.calories,
      normalize(entry.title),
      normalize(entry.description),
    ]);
    const source = first.get(key);
    if (source) copies.set(slot.id, source);
    else first.set(key, slot.id);
  }
  return copies;
}

// A repair can be shared only when each affected slot needs the same
// correction. A single-slot edit must never propagate to an unaffected meal.
export function repeatedRepairs(
  week: Week,
  meals: Meal[],
  targets: string[],
  errors: Issue[],
  stalled = new Set<string>(),
) {
  const entries = new Map(meals.map((m) => [m.slotId, m.recipe]));
  const first = new Map<string, string>();
  const copies = new Map<string, string>();
  for (const slot of week.slots) {
    if (
      !targets.includes(slot.id) ||
      (slot.meal !== "breakfast" && slot.meal !== "snack")
    )
      continue;
    const recipe = entries.get(slot.id)!;
    if (
      recipe.components.length ||
      recipe.lines.some((l) => l.kind === "PREPARED")
    )
      continue;
    const issues = errors.filter(
      (i) => !i.slotIds.length || i.slotIds.includes(slot.id),
    );
    if (!issues.length || issues.some((i) => i.slotIds.length !== 1)) continue;
    const key = digest([
      slot.meal,
      slot.calories,
      recipe,
      stalled.has(slot.id),
      issues.map((i) => [
        i.code,
        i.scope,
        i.message,
        i.conflicts ?? [],
        i.path?.replace(/^meals\.\d+\./, ""),
      ]),
    ]);
    const source = first.get(key);
    if (source) copies.set(slot.id, source);
    else first.set(key, slot.id);
  }
  return copies;
}
