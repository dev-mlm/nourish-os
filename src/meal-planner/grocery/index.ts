import { trace } from "../trace.js";
import { randomUUID } from "node:crypto";
import {
  ItemCategory,
  SpecialtyReason,
  Unit,
  type Item,
  type Output,
  type StoredPreference,
} from "../../schema.js";
import {
  digest,
  Plan,
  Requirement,
  type GroceryInput,
  type Ports,
  type Projection,
} from "../contracts/index.js";

const approvals = new WeakMap<GroceryInput, string>();

export const prepareGroceryInput: Ports["prepareGroceryInput"] = (
  raw,
  verify,
  project,
) => {
  const plan = Plan.parse(raw);
  if (verify(plan) !== true) throw Error("Current approval required");
  const projection = project(plan);
  const input = {
    plan,
    projection: {
      purchases: Requirement.array().parse(projection.purchases),
      pantry: Requirement.array().parse(projection.pantry),
    },
  };
  approvals.set(input, digest(input));
  return input;
};

export function manualContent(raw: string): string {
  // Check content even in renamed files, partial JSON and mixed manual batches.
  const reserved =
    /nourish-week-|["']configDigest["']\s*:|["']slotId["']\s*:[\s\S]*["']recipe["']\s*:/i;
  let decoded = "";
  try {
    decoded = JSON.stringify(JSON.parse(raw));
  } catch {
    /* Markdown and plain text */
  }
  if (reserved.test(raw) || reserved.test(decoded)) {
    throw Error("Generated records require the weekly approval pipeline");
  }
  return raw;
}

export function buildOptimizedSearchQuery(
  baseQuery: string,
  preferredBrands?: string[],
  dietaryTags?: string[],
) {
  const parts = preferredBrands?.length ? [preferredBrands[0]] : [];
  for (const tag of dietaryTags ?? []) {
    if (!baseQuery.toLowerCase().includes(tag.toLowerCase())) parts.push(tag);
  }
  return [...parts, baseQuery].join(" ").replace(/\s+/g, " ").trim();
}

type Line = Projection["purchases"][number];
const normalize = (text: string) =>
  text.trim().toLowerCase().replace(/\s+/g, " ");
const measures = new Map<Unit, [string, number]>([
  [Unit.Gram, ["mass", 1]],
  [Unit.Kilogram, ["mass", 1000]],
  [Unit.Pound, ["mass", 453.59237]],
  [Unit.Ounce, ["mass", 28.349523125]],
  [Unit.Milliliter, ["volume", 1]],
  [Unit.Liter, ["volume", 1000]],
  // US liquid measure
  [Unit.FluidOunce, ["volume", 29.5735295625]],
  [Unit.Gallon, ["volume", 3785.411784]],
  [Unit.Quart, ["volume", 946.352946]],
  [Unit.Pint, ["volume", 473.176473]],
]);

// Sum base-ten amounts in a common dimension before rounding a retail count.
// Exact decimals avoid an extra package for inputs such as 0.1 + 0.2.
function decimal(value: number) {
  if (!Number.isFinite(value) || value <= 0)
    throw Error("Invalid retail amount");
  const [digits, power] = String(value).split("e");
  return {
    coefficient: BigInt(digits.replace(".", "")),
    scale: (digits.split(".")[1]?.length ?? 0) - Number(power ?? 0),
  };
}

const dimensionOf = (unit: Unit) => measures.get(unit)?.[0] ?? unit;

// A known package bridges its retail count and its contents. All other
// dimensions must be purchased separately, without guessing weight or density.
function retailGroups(lines: Line[], pref: StoredPreference) {
  const preferred = dimensionOf(pref.packageSizeUnit ?? pref.unit);
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const key =
      line.unit === pref.unit && !measures.has(pref.unit)
        ? preferred
        : dimensionOf(line.unit);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(line);
  }
  return Array.from(groups, ([key, parts]) => ({
    parts,
    preferred: key === preferred,
  }));
}

function quantity(lines: Line[], saved?: StoredPreference) {
  const packaged = saved?.packageSize != null || saved?.packageSizeUnit != null;
  const unit = saved?.unit ?? lines[0].unit;
  const measure = saved?.packageSizeUnit ?? unit;
  const dimension = dimensionOf(measure);
  function base(value: number, source: Unit) {
    const [kind, factor] = measures.get(source) ?? [source, 1];
    if (kind !== dimension) throw Error("Incompatible retail units");
    const a = decimal(value),
      b = decimal(factor);
    return {
      coefficient: a.coefficient * b.coefficient,
      scale: a.scale + b.scale,
    };
  }
  const size = base(saved?.packageSize ?? 1, measure);
  const parts = lines.map((l) =>
    packaged && l.unit === unit && !measures.has(unit) && unit !== measure
      ? {
          coefficient: decimal(l.amount).coefficient * size.coefficient,
          scale: decimal(l.amount).scale + size.scale,
        }
      : base(l.amount, l.unit),
  );
  const scale = Math.max(size.scale, ...parts.map((p) => p.scale));
  const integer = (p: typeof size) =>
    p.coefficient * 10n ** BigInt(scale - p.scale);
  const total = parts.reduce((sum, p) => sum + integer(p), 0n);
  const divisor = integer(size);
  const amount =
    packaged || !measures.has(unit)
      ? Number((total + divisor - 1n) / divisor)
      : Number(total) / Number(divisor);
  if (!(amount > 0) || amount > Number.MAX_SAFE_INTEGER)
    throw Error("Retail amount out of range");
  return amount;
}

export const buildCart: Ports["buildCart"] = async (input, existing, now) => {
  if (approvals.get(input) !== digest(input))
    throw Error("Missing or changed approved input");
  const { plan, projection } = input;
  const generatedAt = now.toISOString();
  const cart: Output = {
    cartId: randomUUID(),
    generatedAt,
    sourceFiles: ["data/meal-plans/" + plan.week.start + ".json"],
    normalItems: [],
    specialtyItems: [],
  };
  const preferences = structuredClone(existing);
  const lookup = new Map<string, StoredPreference>();
  for (const pref of preferences) {
    for (const name of [pref.name, ...(pref.aliases ?? [])]) {
      const key = normalize(name);
      if (lookup.has(key) && lookup.get(key) !== pref)
        throw Error("Ambiguous preference alias");
      lookup.set(key, pref);
    }
  }
  const canonical = (line: Line) =>
    normalize(lookup.get(normalize(line.name))?.name ?? line.name);
  const pantry = new Set(projection.pantry.map(canonical));
  const groups = new Map<string, Line[]>();
  for (const line of projection.purchases) {
    const key = canonical(line);
    if (pantry.has(key))
      throw Error("Conflicting pantry and purchase classifications");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(line);
  }
  for (const [key, lines] of groups) {
    const first = lines[0];
    const saved = lookup.get(key);
    const tags = [
      ...new Set([
        ...(saved?.dietaryTags ?? []),
        ...lines.flatMap((l) => l.tags),
      ]),
    ];
    const pref: StoredPreference = saved ?? {
      id: randomUUID(),
      name: first.name,
      searchQuery: first.name,
      category: ItemCategory.Other,
      unit: first.unit,
      allowSubstitutions: true,
      isSpecialty: false,
      aliases: [],
      updatedAt: generatedAt,
      ...(tags.length ? { dietaryTags: tags } : {}),
    };
    if (!saved) preferences.push(pref);
    const { aliases, updatedAt, packageSize, packageSizeUnit, ...fields } =
      pref;

    const report = (reason: "split" | "quantity-error") =>
      trace({
        stage: "grocery",
        reason,
        ingredient: pref.name.replace(/\s+/g, " ").trim().slice(0, 80),
        units: [...new Set(lines.map((l) => l.unit))],
        preferredUnit: pref.unit,
        packageUnit: packageSizeUnit,
      });
    if (packageSize != null || packageSizeUnit != null) {
      if (
        !packageSizeUnit ||
        !packageSize ||
        packageSize < 0 ||
        !Number.isFinite(packageSize)
      ) {
        report("quantity-error");
        throw Error("Incomplete package size");
      }
    }
    const batches = retailGroups(lines, pref);
    if (batches.some((b) => !b.preferred)) report("split");
    const reasons = new Set(pref.specialtyReasons ?? []);
    if (pref.requiredVendor && !reasons.size)
      reasons.add(SpecialtyReason.StoreExclusive);
    for (const { parts, preferred } of batches) {
      let amount: number;
      try {
        amount = quantity(parts, preferred ? saved : undefined);
      } catch (error) {
        report("quantity-error");
        throw error;
      }
      const item: Item = {
        ...fields,
        ...(preferred
          ? { packageSize, packageSizeUnit }
          : {
              id: digest([pref.id, dimensionOf(parts[0].unit)]),
              unit: parts[0].unit,
            }),
        quantity: amount,
        searchQuery: buildOptimizedSearchQuery(
          pref.searchQuery || pref.name,
          pref.preferredBrands,
          tags,
        ),
        ...(tags.length ? { dietaryTags: tags } : {}),
        isSpecialty: pref.isSpecialty || reasons.size > 0,
        ...(reasons.size ? { specialtyReasons: [...reasons] } : {}),
        sourceRecipes: [...new Set(parts.map((l) => l.title))],
      };
      (item.isSpecialty ? cart.specialtyItems : cart.normalItems).push(item);
    }
  }
  if (preferences.length !== existing.length)
    preferences.sort((a, b) => a.name.localeCompare(b.name));
  return { cart, preferences };
};
