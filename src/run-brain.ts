import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import {
  Item,
  LLMExtractionBatchSchema,
  Output,
  SpecialtyReason,
  StoredPreference
} from "./schema.js";

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

function loadPreferences(dbPath: string): StoredPreference[] {
  if (!fs.existsSync(dbPath)) return [];
  const raw = fs.readFileSync(dbPath, "utf-8").trim();
  return raw ? JSON.parse(raw) : [];
}

function buildOptimizedSearchQuery(
  baseQuery: string,
  preferredBrands?: string[],
  dietaryTags?: string[]
): string {
  const parts: string[] = [];
  if (preferredBrands?.length) parts.push(preferredBrands[0]);
  if (dietaryTags?.length) {
    for (const tag of dietaryTags) {
      if (!baseQuery.toLowerCase().includes(tag.toLowerCase())) {
        parts.push(tag);
      }
    }
  }
  parts.push(baseQuery);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

async function main() {
  const rawFilesInput = process.env.MEAL_PLAN_FILES || "";
  const files = rawFilesInput
    .split("\n")
    .map((f) => f.trim())
    .filter((f) => f.length > 0 && fs.existsSync(f) && !f.endsWith(".gitkeep"));

  if (files.length === 0) {
    console.log("No readable meal plan files found to process. Exiting cleanly.");
    return;
  }

  const combinedPlans = files
    .map((file) => `--- SOURCE FILE: ${path.basename(file)} ---\n${fs.readFileSync(file, "utf-8")}`)
    .join("\n\n");

  const dbPath = path.resolve("data/preferences.json");
  const preferences = loadPreferences(dbPath);

  // Build lookup maps by ID and lowercase name/alias
  const prefById = new Map<string, StoredPreference>();
  const prefByName = new Map<string, StoredPreference>();
  for (const pref of preferences) {
    prefById.set(pref.id, pref);
    prefByName.set(pref.name.toLowerCase().trim(), pref);
    for (const alias of pref.aliases ?? []) {
      prefByName.set(alias.toLowerCase().trim(), pref);
    }
  }

  // Compact glossary keeps prompt small even with hundreds of saved items
  const compactGlossary = preferences.map((p) => ({
    id: p.id,
    name: p.name,
    aliases: p.aliases ?? []
  }));

  const completion = await openai.chat.completions.parse({
    model: "gpt-4o-2024-08-06",
    temperature: 0.1,
    messages: [
      {
        role: "system",
        content: [
          "You are a precision retail grocery normalization engine.",
          "1. Extract every grocery ingredient across the provided meal plans (ignore tap water, salt/pepper if basic pantry staples unless specified with quantities).",
          "2. Deduplicate semantically identical items across recipes and sum their quantities into retail-purchasable units (e.g., convert '3 cloves garlic' + '4 cloves garlic' into 1 COUNT Garlic Bulb; convert '24 oz diced tomatoes' across recipes into 2 CAN with packageSize 14.5 OZ).",
          "3. Match each item against the Known Preferences Glossary below. If an item matches a glossary entry or alias, set matchedPreferenceId to its exact UUID and use its canonical name.",
          `Known Preferences Glossary:\n${JSON.stringify(compactGlossary)}`
        ].join("\n")
      },
      { role: "user", content: combinedPlans }
    ],
    response_format: zodResponseFormat(LLMExtractionBatchSchema, "normalized_grocery_batch")
  });

  const extracted = completion.choices[0]?.message?.parsed;
  if (!extracted) {
    throw new Error("OpenAI failed to return a valid structured grocery response.");
  }

  const normalItems: Item[] = [];
  const specialtyItems: Item[] = [];
  let dbModified = false;
  const now = new Date().toISOString();

  for (const raw of extracted.items) {
    const saved =
      (raw.matchedPreferenceId ? prefById.get(raw.matchedPreferenceId) : undefined) ??
      prefByName.get(raw.name.toLowerCase().trim());

    const mergedDietaryTags = Array.from(
      new Set([...(saved?.dietaryTags ?? []), ...(raw.inferredDietaryTags ?? [])])
    );

    // Determine specialty routing (DB rules take precedence; fallback to recipe freshness requirement)
    const specialtyReasons = new Set<SpecialtyReason>(saved?.specialtyReasons ?? []);
    if (raw.inferredFreshnessSensitive && !saved) {
      specialtyReasons.add(SpecialtyReason.RequiresFreshness);
    }
    if (saved?.requiredVendor && specialtyReasons.size === 0) {
      specialtyReasons.add(SpecialtyReason.StoreExclusive);
    }

    const isSpecialty =
      saved?.isSpecialty ??
      (specialtyReasons.size > 0 || Boolean(saved?.requiredVendor));

    const id = saved?.id ?? crypto.randomUUID();
    const canonicalName = saved?.name ?? raw.name.trim();
    const searchQuery = buildOptimizedSearchQuery(
      raw.baseSearchQuery,
      saved?.preferredBrands,
      mergedDietaryTags
    );

    const item: Item = {
      id,
      name: canonicalName,
      searchQuery,
      category: saved?.category ?? raw.category,
      quantity: raw.quantity,
      unit: raw.unit,
      ...(raw.packageSize ?? saved?.packageSize
        ? { packageSize: raw.packageSize ?? saved?.packageSize }
        : {}),
      ...(raw.packageSizeUnit ?? saved?.packageSizeUnit
        ? { packageSizeUnit: raw.packageSizeUnit ?? saved?.packageSizeUnit }
        : {}),
      ...(saved?.preferredBrands?.length ? { preferredBrands: saved.preferredBrands } : {}),
      ...(saved?.excludedBrands?.length ? { excludedBrands: saved.excludedBrands } : {}),
      ...(mergedDietaryTags.length ? { dietaryTags: mergedDietaryTags } : {}),
      allowSubstitutions: saved?.allowSubstitutions ?? true,
      isSpecialty,
      ...(specialtyReasons.size > 0
        ? { specialtyReasons: Array.from(specialtyReasons) }
        : {}),
      ...(saved?.requiredVendor ? { requiredVendor: saved.requiredVendor } : {}),
      ...(saved?.preferredInstacartStore
        ? { preferredInstacartStore: saved.preferredInstacartStore }
        : {}),
      sourceRecipes: raw.sourceRecipes
    };

    // Seed newly discovered items into preferences.json so user can edit them easily
    if (!saved) {
      const newPref: StoredPreference = {
        id,
        name: canonicalName,
        searchQuery: raw.baseSearchQuery,
        category: item.category,
        unit: item.unit,
        ...(item.packageSize ? { packageSize: item.packageSize } : {}),
        ...(item.packageSizeUnit ? { packageSizeUnit: item.packageSizeUnit } : {}),
        ...(mergedDietaryTags.length ? { dietaryTags: mergedDietaryTags } : {}),
        allowSubstitutions: true,
        isSpecialty,
        ...(specialtyReasons.size > 0
          ? { specialtyReasons: Array.from(specialtyReasons) }
          : {}),
        aliases: [],
        updatedAt: now
      };
      preferences.push(newPref);
      prefById.set(id, newPref);
      prefByName.set(canonicalName.toLowerCase(), newPref);
      dbModified = true;
    }

    if (item.isSpecialty) {
      specialtyItems.push(item);
    } else {
      normalItems.push(item);
    }
  }

  const cartId = crypto.randomUUID();
  const output: Output = {
    cartId,
    generatedAt: now,
    sourceFiles: files,
    normalItems,
    specialtyItems
  };

  fs.mkdirSync("data/output/history", { recursive: true });
  fs.writeFileSync("data/output/latest_cart.json", JSON.stringify(output, null, 2) + "\n");
  fs.writeFileSync(
    `data/output/history/${now.slice(0, 10)}_${cartId.slice(0, 8)}.json`,
    JSON.stringify(output, null, 2) + "\n"
  );

  if (dbModified) {
    preferences.sort((a, b) => a.name.localeCompare(b.name));
    fs.writeFileSync(dbPath, JSON.stringify(preferences, null, 2) + "\n");
  }

  console.log(
    `Cart ${cartId} generated: ${normalItems.length} normal items, ${specialtyItems.length} specialty items.`
  );
}

main().catch((err) => {
  console.error("Brain execution failed:", err);
  process.exit(1);
});
