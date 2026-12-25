import {
  Config,
  Plan,
  digest,
} from "../../../src/meal-planner/contracts/index.ts";
export const config = Config.parse({
  version: 1,
  people: 2,
  schedule: Array.from({ length: 7 }, (_, i) => ({
    day: (i + 1) % 7,
    dinner: 500,
    ...(i === 1 ? { lunch: 400 } : {}),
  })),
});
export const week = {
  start: "2026-01-05",
  shopping: "2026-01-04",
  trigger: "2026-01-03T11:00:00.000Z",
  slots: config.schedule.flatMap((_, i) =>
    (i === 1 ? ["lunch", "dinner"] : ["dinner"]).map((meal) => {
      const date = "2026-01-" + String(i + 5).padStart(2, "0");
      return {
        id: date + "-" + meal,
        date,
        meal,
        calories: meal === "lunch" ? 400 : 500,
      };
    }),
  ),
};
const purchase = (name) => ({
  kind: "PURCHASE",
  name,
  amount: 600,
  unit: "G",
  display: "600 g",
  tags: [],
});
export const plan = Plan.parse({
  kind: "nourish-week-v1",
  id: "week-2026-01-05",
  revision: 1,
  configDigest: digest(config),
  generatedAt: week.trigger,
  week,
  meals: week.slots.map(({ id, meal, calories }, i) => {
    const food = [
        "chicken",
        "chicken",
        "salmon",
        "tofu",
        "beef",
        "lentils",
        "pork",
        "shrimp",
      ][i],
      lunch = meal === "lunch";
    return {
      slotId: id,
      recipe: {
        id: "meal-" + i,
        version: 1,
        title: food + (lunch ? " salad" : " skillet"),
        method: lunch ? "assemble" : "saute",
        cuisine: "American",
        people: 2,
        servings: i === 0 ? 4 : 2,
        calories,
        nutritionSource: "model",
        activeMinutes: 10,
        totalMinutes: lunch ? 10 : 30,
        equipment: lunch ? [] : ["pans", "stove"],
        prepSession: false,
        lines: lunch
          ? [
              {
                kind: "PREPARED",
                componentId: "extra",
                amount: 220,
                unit: "G",
                display: "220 g",
              },
              purchase("lettuce"),
            ]
          : [
              purchase(food),
              {
                ...purchase("salt"),
                amount: 1,
                display: "1 g",
                kind: "PANTRY",
              },
            ],
        components: i
          ? []
          : [
              {
                id: "extra",
                name: "cooked chicken",
                rawNames: ["chicken"],
                yield: 440,
                reserved: 220,
                unit: "G",
              },
            ],
        steps: lunch
          ? ["Toss cooked chicken with lettuce."]
          : [
              "Season " + food + " with salt.",
              "Saute until done.",
              ...(i ? [] : ["Reserve 220 g for lunch."]),
            ],
        storage: i ? "" : "Refrigerate reserved chicken.",
        assembly: lunch ? "Combine with lettuce." : "",
      },
    };
  }),
});
export const context = { favorites: [], history: [], signals: [] },
  memory = { favorites: [], feedback: [] };
export const favorite = { ...memory, favorites: [plan.meals[2].recipe] };
export const approve = {
  version: 1,
  type: "approve",
  at: week.trigger,
  eventId: "a",
  planId: plan.id,
  revision: 1,
  digest: digest(plan),
};
export const stale = { ...approve, revision: 2 };
export const review = {
  plan,
  events: [],
  approval: null,
  veto: null,
  issues: [],
  published: false,
  options: [],
  explanation: "",
  expiresAt: "2026-01-04T07:00:00Z",
};
export const skipped = {
  ...config,
  schedule: config.schedule.filter((s) => s.day !== 2),
};
export const duplicate = [purchase("beans"), purchase("beans")];
export const cart = {
  cartId: "abcd1234",
  generatedAt: week.trigger,
  sourceFiles: ["data/meal-plans/" + week.start + ".json"],
  normalItems: [],
  specialtyItems: [],
};
export const muse = [
  review,
  approve,
  { ...review, approval: approve, published: true, events: [approve] },
];
export const budgetFailure = new Error("API cap exhausted");
export function fake(outputs = [], files = {}) {
  const model = {
    async call({ schema }) {
      const value = outputs.shift();
      if (value instanceof Error) throw value;
      return schema.parse(value);
    },
  };
  return {
    model: () => model,
    now: () => new Date(week.trigger),
    read: (k) => files[k],
    publish: (f) => Object.assign(files, structuredClone(f)),
    ports: new Proxy(
      {},
      {
        get:
          (_, key) =>
          (...args) => {
            const fn = files[key];
            if (!fn) throw Error("Unexpected " + key);
            return fn(...args);
          },
      },
    ),
  };
}

// Model stages submit a schedule and only additional raw ingredients.
export const coordination = plan.meals.map(({ slotId, recipe }) => ({
  slotId,
  instructions: "Use coordinated portions.",
  reservations: recipe.components.map(
    ({ id, name, yield: quantity, unit }) => ({
      id,
      name,
      yield: quantity,
      unit,
      inputs: [recipe.lines[0]],
      consumers: [{ slotId: plan.meals[1].slotId, amount: 220 }],
    }),
  ),
}));
export function drafts(rows) {
  return rows.map(
    ({ slotId, recipe: { id, version, components, lines, ...recipe } }) => ({
      slotId,
      recipe: {
        ...recipe,
        lines: lines.filter(
          (l) =>
            l.kind !== "PREPARED" &&
            !components.some((c) => c.rawNames.includes(l.name)),
        ),
      },
    }),
  );
}

export function bodies(rows) {
  return rows.map(({ slotId, recipe: { id, version, ...recipe } }) => ({
    slotId,
    recipe,
  }));
}
