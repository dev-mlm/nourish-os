import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
    ItemCategory,
    PreferenceUpdatePayloadSchema,
    StoredPreference,
    Unit
} from "./schema.js";

function main() {
    const rawPayload = process.env.PREFERENCE_UPDATES;
    if (!rawPayload) {
        throw new Error("PREFERENCE_UPDATES environment variable is empty.");
    }

    const patches = PreferenceUpdatePayloadSchema.parse(JSON.parse(rawPayload));
    const dbPath = path.resolve("data/preferences.json");
    const db: StoredPreference[] = fs.existsSync(dbPath)
        ? JSON.parse(fs.readFileSync(dbPath, "utf-8"))
        : [];

    const now = new Date().toISOString();

    for (const patch of patches) {
        const idx = db.findIndex(
            (p) =>
                (patch.id && p.id === patch.id) ||
                p.name.toLowerCase() === patch.name.toLowerCase().trim()
        );

        if (idx !== -1) {
            const existing = db[idx];
            const mergedAliases = Array.from(
                new Set([...(existing.aliases ?? []), ...(patch.aliases ?? [])])
            );

            db[idx] = {
                ...existing,
                ...patch,
                // Allow Muse to explicitly clear vendor locks by sending null
                requiredVendor:
                    patch.requiredVendor === null
                        ? undefined
                        : (patch.requiredVendor ?? existing.requiredVendor),
                preferredInstacartStore:
                    patch.preferredInstacartStore === null
                        ? undefined
                        : (patch.preferredInstacartStore ?? existing.preferredInstacartStore),
                aliases: mergedAliases,
                updatedAt: now
            };
        } else {
            db.push({
                id: patch.id ?? crypto.randomUUID(),
                name: patch.name.trim(),
                searchQuery: patch.name.trim(),
                category: patch.category ?? ItemCategory.Other,
                unit: patch.unit ?? Unit.Count,
                packageSize: patch.packageSize,
                packageSizeUnit: patch.packageSizeUnit,
                preferredBrands: patch.preferredBrands,
                excludedBrands: patch.excludedBrands,
                dietaryTags: patch.dietaryTags,
                allowSubstitutions: patch.allowSubstitutions ?? true,
                isSpecialty: patch.isSpecialty ?? false,
                specialtyReasons: patch.specialtyReasons,
                requiredVendor: patch.requiredVendor ?? undefined,
                preferredInstacartStore: patch.preferredInstacartStore ?? undefined,
                aliases: patch.aliases ?? [],
                updatedAt: now
            });
        }
    }

    db.sort((a, b) => a.name.localeCompare(b.name));
    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2) + "\n");
    console.log(`Committed ${patches.length} preference updates to data/preferences.json.`);
}

main();