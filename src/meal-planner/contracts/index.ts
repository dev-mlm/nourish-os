import { z } from "zod";
import { createHash } from "node:crypto";
import { Unit, type Output, type StoredPreference } from "../../schema.js";

export const digest = (value: unknown): string =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest("hex");

const str = z.string().trim().min(1).max(1000),
  strings = z.array(str);
export const Id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/),
  date = z.iso.date(),
  utc = z.iso.datetime();
const positive = z.number().positive(),
  count = z.int().positive(),
  day = z.int().min(0).max(6);
export const Config = z.strictObject({
  version: z.literal(1),
  people: count,
  schedule: z
    .array(
      z.strictObject({
        day,
        breakfast: positive.optional(),
        lunch: positive.optional(),
        dinner: positive.optional(),
        snacks: z.array(positive).default([]),
      }),
    )
    .min(1)
    .max(7),
  tolerance: z.number().min(0).max(1).default(0.1),
  cuisines: strings.default(["random"]),
  goals: strings.default([]),
  dislikes: strings.default([]),
  allergens: strings.default([]),
  restrictions: strings.default([]),
  microwave: z.boolean().default(true),
  prepSession: z.boolean().default(false),
  activeMinutes: count.default(20),
  totalMinutes: count.default(60),
  equipment: strings.default([
    "pots",
    "pans",
    "oven",
    "stove",
    "air fryer",
    "microwave",
    "Instant Pot",
  ]),
  staples: strings.default(["salt", "black pepper", "neutral cooking oil"]),
  groceryUSD: z.number().nonnegative().nullable().default(null),
  apiUSD: z.number().nonnegative().default(10),
  historyWeeks: z.int().min(4).max(6).default(6),
  zone: str.default("America/Denver"),
  triggerDay: day.default(6),
  triggerTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default("04:00"),
  shoppingDay: day.default(0),
  startDay: day.default(1),
  shoppingDate: date.optional(),
});
export type Config = z.infer<typeof Config>;
export const Slot = z.strictObject({
  id: Id,
  date,
  meal: z.enum(["breakfast", "lunch", "dinner", "snack"]),
  calories: positive,
});
export type Slot = z.infer<typeof Slot>;
export const Week = z.strictObject({
  start: date,
  shopping: date,
  trigger: utc,
  slots: z.array(Slot).min(1),
});
export type Week = z.infer<typeof Week>;
const raw = {
  name: str,
  amount: positive,
  unit: z.enum(Unit),
  display: str,
  tags: strings,
};
export const Line = z.discriminatedUnion("kind", [
  z.strictObject({ ...raw, kind: z.literal("PURCHASE") }),
  z.strictObject({ ...raw, kind: z.literal("PANTRY") }),
  z.strictObject({
    kind: z.literal("PREPARED"),
    componentId: Id,
    amount: positive,
    unit: z.enum(Unit),
    display: str,
  }),
]);
export type Line = z.infer<typeof Line>;
export const RawLine = z.union([Line.options[0], Line.options[1]]);
export const Component = z.strictObject({
  id: Id,
  name: str,
  rawNames: strings.min(1),
  yield: positive,
  reserved: positive,
  unit: z.enum(Unit),
});
export const Recipe = z.strictObject({
  id: Id,
  version: count,
  title: str,
  cuisine: str,
  method: str,
  people: count,
  servings: count,
  calories: positive,
  nutritionSource: str,
  activeMinutes: z.int().nonnegative(),
  totalMinutes: count,
  equipment: strings,
  prepSession: z.boolean(),
  lines: z.array(Line).min(1),
  components: z.array(Component),
  steps: strings.min(1),
  storage: z.string(),
  assembly: z.string(),
});
export type Recipe = z.infer<typeof Recipe>;
export const RecipeContent = Recipe.omit({ id: true, version: true });
export type RecipeContent = z.infer<typeof RecipeContent>;
export const RecipeVersion = z.strictObject({
  id: Id,
  version: count,
  fingerprint: hash,
});
export type RecipeVersion = z.infer<typeof RecipeVersion>;
export const Meal = z.strictObject({ slotId: Id, recipe: Recipe });
export type Meal = z.infer<typeof Meal>;
export const Plan = z.strictObject({
  kind: z.literal("nourish-week-v1"),
  id: Id,
  revision: count,
  configDigest: hash,
  generatedAt: utc,
  week: Week,
  meals: z.array(Meal).min(1),
});
export type Plan = z.infer<typeof Plan>;
const Conflict = z.strictObject({
  field: z.enum(["id", "title", "key"]),
  source: z.union([z.int().nonnegative(), Id]), // history index or earlier dinner slot
});
export const Issue = z.strictObject({
  code: str,
  conflicts: z.array(Conflict).optional(),
  path: str,
  message: str,
  severity: z.enum(["error", "warning"]),
  scope: z.enum(["menu", "components", "recipes", "config"]),
  slotIds: z.array(Id),
});
export type Issue = z.infer<typeof Issue>;
export const Evidence = z.array(
  z.strictObject({
    name: str,
    unit: z.enum(Unit),
    kcalPerUnit: z.number().nonnegative().nullable(),
    usdPerUnit: z.number().nonnegative().nullable(),
    freshDays: z.int().nonnegative().nullable(),
    source: str,
  }),
);
export type Evidence = z.infer<typeof Evidence>;
export const Requirement = z.strictObject({
  ...raw,
  slotId: Id,
  recipeId: Id,
  title: str,
});
export type Projection = {
  purchases: z.infer<typeof Requirement>[];
  pantry: z.infer<typeof Requirement>[];
};
const binding = { planId: Id, revision: count, digest: hash };
const envelope = { version: z.literal(1), eventId: Id, at: utc, ...binding };
export const Feedback = z.strictObject({
  ...envelope,
  type: z.literal("feedback"),
  slotId: Id,
  rating: z.int().min(1).max(5).optional(),
  notes: str.optional(),
  favorite: z.boolean().optional(),
  substitutions: z.array(z.strictObject({ from: str, to: str })).optional(),
  unused: strings.optional(),
});
export type Feedback = z.infer<typeof Feedback>;
export const Event = z.discriminatedUnion("type", [
  Feedback,
  z.strictObject({ ...envelope, type: z.literal("approve") }),
  z.strictObject({
    ...envelope,
    type: z.literal("veto"),
    slotId: Id,
    reason: str,
  }),
  z.strictObject({ ...envelope, type: z.literal("select"), candidateId: Id }),
]);
export type Event = z.infer<typeof Event>;
export const Memory = z.strictObject({
  feedback: z.array(Feedback),
  favorites: z.array(Recipe),
});
export type Memory = z.infer<typeof Memory>;
export const Context = z.strictObject({
  history: z.array(
    z.strictObject({ start: date, recipeId: Id, title: str, key: str }),
  ),
  favorites: z.array(Recipe),
  signals: strings,
});
export type Context = z.infer<typeof Context>;
export const Option = z.strictObject({
  id: Id,
  impact: str,
  meals: z.array(Meal).min(1),
});
export type Option = z.infer<typeof Option>;
export const Review = z.strictObject({
  plan: Plan,
  issues: z.array(Issue),
  expiresAt: utc,
  events: z.array(Event),
  approval: Event.options[1].nullable(),
  veto: Event.options[2].nullable(),
  options: z.array(Option),
  explanation: z.string(),
  published: z.boolean(),
});
export type Review = z.infer<typeof Review>;
export const Menu = z.array(
  z.strictObject({
    slotId: Id,
    title: str,
    description: str,
    favoriteId: Id.nullable(),
  }),
);
export type Menu = z.infer<typeof Menu>;
// Transient model contract. The planner derives rawNames, reserved totals
// and PREPARED lines from this single schedule before writing v1 recipes.
export const Reservation = Component.omit({
  rawNames: true,
  reserved: true,
}).extend({
  inputs: z.array(RawLine).min(1),
  consumers: z.array(z.strictObject({ slotId: Id, amount: positive })).min(1),
});
export const Coordination = z.array(
  z.strictObject({
    slotId: Id,
    instructions: str,
    reservations: z.array(Reservation),
  }),
);
export type Coordination = z.infer<typeof Coordination>;
export type Purpose =
  | "menu"
  | "components"
  | "recipes"
  | "options"
  | "repair"
  | "grocery";
export type Request<T> = {
  purpose: Purpose;
  system: string;
  input: unknown;
  schema: z.ZodType<T>;
  maxTokens: number;
};
export interface Model {
  call<T>(request: Request<T>): Promise<T>;
}
export type Input = {
  recipeVersions?: readonly RecipeVersion[];
  config: Config;
  week: Week;
  context: Context;
  model: Model;
};
export type Checks = {
  config: Config;
  week: Week;
  context: Context;
  evidence: Evidence;
  similarityKey: (recipe: Recipe) => string;
};
export type GroceryInput = { plan: Plan; projection: Projection };
export type RepairHistory = {
  previous: Plan;
  stalled: string[];
};
export interface Ports {
  parseConfig(raw: unknown): Config;
  resolveWeek(config: Config, now: Date): Week;
  isDue(week: Week, now: Date, existingStarts: string[]): boolean;
  generateMenu(input: Input): Promise<Menu>;
  planComponents(input: Input, menu: Menu): Promise<Coordination>;
  generateRecipes(
    input: Input,
    menu: Menu,
    coordination: Coordination,
  ): Promise<Meal[]>;
  proposeReplacements(
    input: Input,
    plan: Plan,
    slotId: string,
    reason: string,
  ): Promise<{ options: Option[]; explanation: string }>;
  repair(
    input: Input,
    plan: Plan,
    issues: Issue[],
    history?: RepairHistory,
  ): Promise<Meal[]>;
  validatePlan(plan: Plan, checks: Checks): Issue[];
  projectRequirements(plan: Plan): Projection;
  buildContext(
    config: Config,
    start: string,
    approved: Plan[],
    memory: Memory,
  ): Context;
  reduceFeedback(memory: Memory, event: Feedback, plan: Plan): Memory;
  similarityKey(recipe: Recipe): string;
  parseEvent(raw: unknown): Event;
  transition(
    review: Review,
    event: Event,
    now: Date,
    validated?:
      | { options: Option[]; explanation: string }
      | { plan: Plan; issues: Issue[] },
  ): Review;
  buildMuseView(review: Review, now: Date): unknown;
  prepareGroceryInput(
    raw: unknown,
    verify: (plan: Plan) => boolean,
    project: (plan: Plan) => Projection,
  ): GroceryInput;
  buildCart(
    input: GroceryInput,
    preferences: StoredPreference[],
    now: Date,
    model: Model,
  ): Promise<{ cart: Output; preferences: StoredPreference[] }>;
}
export const Charge = z.strictObject({
  id: Id,
  purpose: z.enum([
    "menu",
    "components",
    "recipes",
    "options",
    "repair",
    "grocery",
  ]),
  model: str,
  inputRate: positive,
  outputRate: positive,
  maxInput: count,
  maxOutput: count,
  input: z.int().nonnegative().nullable(),
  output: z.int().nonnegative().nullable(),
  status: z.enum(["reserved", "failed", "complete"]),
  usd: z.number().nonnegative(),
});
export type Charge = z.infer<typeof Charge>;
export interface Runtime {
  approvalSaved?(identity: {
    start: string;
    planId: string;
    revision: number;
    digest: string;
  }): void;
  now(): Date;
  read(path: string): unknown;
  publish(files: Record<string, unknown>): void;
  model(start: string, cap: number): Model;
}
