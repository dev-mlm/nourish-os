import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseConfig,
  resolveWeek,
  isDue,
  localMidnight,
} from "../../../src/meal-planner/policy/index.ts";
import { config, week } from "../fixtures/index.mjs";

const base = { version: 1, people: 2, schedule: [{ day: 1, dinner: 500 }] };
const resolve = (iso, overrides = {}) =>
  resolveWeek(parseConfig({ ...base, ...overrides }), new Date(iso));

test("example parses, household defaults and explicit zeros remain distinct", () => {
  const sample = JSON.parse(
    readFileSync(
      new URL(
        "../../../data/meal-planner/config.example.json",
        import.meta.url,
      ),
    ),
  );
  assert.deepEqual(
    parseConfig(sample),
    parseConfig({ ...base, schedule: sample.schedule }),
  );
  const custom = {
    groceryUSD: 0,
    apiUSD: 0,
    tolerance: 0,
    historyWeeks: 4,
    equipment: [],
    microwave: false,
    prepSession: true,
    staples: [],
    allergens: ["milk"],
    cuisines: ["Italian"],
  };
  assert.deepEqual(parseConfig({ ...base, ...custom }), {
    ...parseConfig(base),
    ...custom,
  });
});

test("weekly fixture, delayed runs and duplicates", () => {
  for (const [iso, due] of [
    ["2026-01-03T10:59Z", false],
    [week.trigger, true],
    ["2026-01-03T22:00Z", true],
  ]) {
    const now = new Date(iso);
    assert.deepEqual(resolveWeek(config, now), week);
    assert.equal(isDue(week, now, []), due);
    assert.equal(isDue(week, now, [week.start]), false);
  }
  const expired = new Date("2026-01-04T11:00Z");
  assert.equal(isDue(week, expired, []), false);
  assert.equal(resolveWeek(config, expired).start, "2026-01-12");
});

test("year rollover and midweek start with independent meals and snack targets", () => {
  const resolved = resolve("2025-12-27T11:00Z", {
    startDay: 3,
    shoppingDate: "2025-12-30",
    schedule: [
      { day: 1, lunch: 400 },
      { day: 3, breakfast: 300, snacks: [80, 100] },
      { day: 4, snacks: [90] },
    ],
  });
  assert.equal(resolved.shopping, "2025-12-30");
  assert.equal(resolved.start, "2025-12-31");
  assert.deepEqual(
    resolved.slots.map((s) => [s.id, s.calories]),
    [
      ["2025-12-31-breakfast", 300],
      ["2025-12-31-snack-1", 80],
      ["2025-12-31-snack-2", 100],
      ["2026-01-01-snack-1", 90],
      ["2026-01-05-lunch", 400],
    ],
  );
});

test("DST gaps shift forward and folds use the earlier occurrence", () => {
  const sunday = { triggerDay: 0, shoppingDay: 1, startDay: 2 };
  assert.equal(
    resolve("2026-03-08T08:00Z", { ...sunday, triggerTime: "02:30" }).trigger,
    "2026-03-08T09:30:00.000Z",
  );
  assert.equal(
    resolve("2026-11-01T08:30Z", { ...sunday, triggerTime: "01:30" }).trigger,
    "2026-11-01T07:30:00.000Z",
  );
  assert.equal(
    localMidnight("2026-03-09", config.zone) -
      localMidnight("2026-03-08", config.zone),
    23 * 3600000,
  );
  assert.equal(
    localMidnight("2026-11-02", config.zone) -
      localMidnight("2026-11-01", config.zone),
    25 * 3600000,
  );
  assert.equal(
    resolve("2026-01-02T21:00Z", { zone: "Asia/Kathmandu" }).trigger,
    "2026-01-02T22:15:00.000Z",
  );
});

test("invalid settings identify the offending field", () => {
  for (const [field, value] of [
    ["schedule", [{ day: 1 }]],
    [
      "schedule",
      [
        { day: 1, dinner: 20 },
        { day: 1, lunch: 25 },
      ],
    ],
    ["zone", "Mars/Olympus"],
    ["zone", "+02:00"],
    ["triggerTime", "24:01"],
    ["people", 0],
    ["shoppingDay", 2],
    ["shoppingDate", "2026-01-06"],
    ["shoppingDate", "2026-01-03"],
    ["historyWeeks", 3],
    ["apiUSD", -1],
    ["schedule", [{ day: 1, snacks: [0] }]],
  ]) {
    assert.throws(
      () => resolve(week.trigger, { [field]: value }),
      (e) => e.issues.some((issue) => issue.path[0] === field),
    );
  }
  assert.throws(
    () => parseConfig({ ...base, equipment: ["oven"] }),
    /microwave/,
  );
});
