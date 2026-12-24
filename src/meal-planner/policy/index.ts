import { z } from "zod";
import { Config, Week, type Slot } from "../contracts/index.js";

const DAY = 86_400_000;

// Sunday is 0. The plan begins strictly after the generation date.
function daysUntil(from: number, to: number): number {
  return (to - from + 7) % 7 || 7;
}

const settings = Config.superRefine((config, ctx) => {
  function invalid(path: (string | number)[], message: string) {
    ctx.addIssue({ code: "custom", path, message });
  }
  try {
    if (/^[+-]/.test(config.zone)) throw new RangeError();
    new Intl.DateTimeFormat("en", { timeZone: config.zone });
  } catch {
    invalid(["zone"], "Choose an IANA time zone such as America/Denver");
  }
  const weekdays = new Set<number>();
  config.schedule.forEach(
    ({ day, breakfast, lunch, dinner, snacks }, index) => {
      if (weekdays.has(day))
        invalid(["schedule", index, "day"], "Combine meals for this weekday");
      weekdays.add(day);
      if (!breakfast && !lunch && !dinner && !snacks.length) {
        invalid(
          ["schedule", index],
          "Set at least one calorie target or omit this day",
        );
      }
    },
  );
  if (
    config.microwave &&
    !config.equipment.some((item) => item.toLowerCase() === "microwave")
  ) {
    invalid(
      ["microwave"],
      "Disable reheating or include microwave in equipment",
    );
  }
  if (
    !config.shoppingDate &&
    daysUntil(config.triggerDay, config.shoppingDay) >
      daysUntil(config.triggerDay, config.startDay)
  ) {
    invalid(
      ["shoppingDay"],
      "Shop after the trigger date and by the plan start",
    );
  }
});

export function parseConfig(raw: unknown): Config {
  return settings.parse(raw);
}

// UTC midnight here encodes a calendar label, never an elapsed local day.
function shift(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

function calendar(zone: string) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  function wallTime(ms: number): string {
    const p = Object.fromEntries(
      format.formatToParts(ms).map((part) => [part.type, part.value]),
    );
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`;
  }
  function instant(date: string, time: string): Date {
    const target = Date.parse(`${date}T${time}:00Z`);
    // Try offsets on both sides of a transition. Prefer the first occurrence
    // of a repeated time. In a gap use the old offset to shift forward.
    const candidates = [target - DAY, target + DAY].map((sample) => {
      const offset = Date.parse(wallTime(sample)) - sample;
      return target - offset;
    });
    return new Date(
      candidates.find((ms) => Date.parse(wallTime(ms)) === target) ??
        candidates[0],
    );
  }
  return { wallTime, instant };
}

export function localMidnight(date: string, zone: string): Date {
  return calendar(zone).instant(z.iso.date().parse(date), "00:00");
}

export function resolveWeek(config: Config, now: Date): Week {
  const { wallTime, instant } = calendar(config.zone);
  const today = wallTime(now.getTime()).slice(0, 10);
  const weekday = new Date(today).getUTCDay();
  let generation = shift(today, -((weekday - config.triggerDay + 7) % 7));
  let trigger = instant(generation, config.triggerTime);
  if (now.getTime() - trigger.getTime() >= DAY) {
    generation = shift(generation, 7);
    trigger = instant(generation, config.triggerTime);
  }
  const start = shift(
    generation,
    daysUntil(config.triggerDay, config.startDay),
  );
  const shopping =
    config.shoppingDate ??
    shift(generation, daysUntil(config.triggerDay, config.shoppingDay));
  if (shopping <= generation || shopping > start) {
    throw new z.ZodError([
      {
        code: "custom",
        path: [config.shoppingDate ? "shoppingDate" : "shoppingDay"],
        message: `Choose a shopping date after ${generation} and no later than ${start}`,
      },
    ]);
  }

  const slots: Slot[] = [];
  for (let index = 0; index < 7; index++) {
    const entry = config.schedule.find(
      (row) => row.day === (config.startDay + index) % 7,
    );
    if (!entry) continue;
    const date = shift(start, index);
    for (const meal of ["breakfast", "lunch", "dinner"] as const) {
      const calories = entry[meal];
      if (calories !== undefined)
        slots.push({ id: `${date}-${meal}`, date, meal, calories });
    }
    entry.snacks.forEach((calories, i) => {
      slots.push({
        id: `${date}-snack-${i + 1}`,
        date,
        meal: "snack",
        calories,
      });
    });
  }
  return Week.parse({ start, shopping, trigger: trigger.toISOString(), slots });
}

export function isDue(
  week: Week,
  now: Date,
  existingStarts: string[],
): boolean {
  const elapsed = now.getTime() - Date.parse(week.trigger);
  return elapsed >= 0 && elapsed < DAY && !existingStarts.includes(week.start);
}
