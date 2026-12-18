import { z } from "zod";

export enum ItemCategory {
    Fresh = "FRESH",
    MeatSeafood = "MEAT_SEAFOOD",
    DairyEggs = "DAIRY_EGGS",
    Bakery = "BAKERY",
    Pantry = "PANTRY",
    Frozen = "FROZEN",
    Beverages = "BEVERAGES",
    Other = "OTHER"
}

export enum Unit {
    Ounce = "OZ", Pound = "LB", Gram = "G", Kilogram = "KG",
    FluidOunce = "FL_OZ", Milliliter = "ML", Liter = "L",
    Gallon = "GAL", Quart = "QT", Pint = "PT",
    Count = "COUNT", Can = "CAN", Jar = "JAR", Bottle = "BOTTLE",
    Box = "BOX", Bag = "BAG", Bunch = "BUNCH", Pack = "PACK"
}

export enum SpecialtyReason {
    RequiresFreshness = "REQUIRES_FRESHNESS",
    HigherQuality = "HIGHER_QUALITY",
    StoreExclusive = "STORE_EXCLUSIVE",
    DietaryRestriction = "DIETARY_RESTRICTION",
    BrandMandate = "BRAND_MANDATE"
}

export enum Vendor {
    Walmart = "WALMART",
    Instacart = "INSTACART"
}

// 1. Core Item Payload sent to Muse (exact match to design spec)
export interface Item {
    id: string;
    name: string;
    searchQuery: string;
    category: ItemCategory;
    quantity: number;
    unit: Unit;
    packageSize?: number;
    packageSizeUnit?: Unit;
    preferredBrands?: string[];
    excludedBrands?: string[];
    dietaryTags?: string[];
    allowSubstitutions: boolean;
    isSpecialty: boolean;
    specialtyReasons?: SpecialtyReason[];
    requiredVendor?: Vendor;
    preferredInstacartStore?: string;
    sourceRecipes?: string[];
}

// 2. Stored Brain DB Record (extends Item defaults with synonym aliases)
export interface StoredPreference extends Omit<Item, "quantity" | "sourceRecipes"> {
    aliases?: string[]; // e.g., ["Garbanzo Beans", "Ceci Beans"] -> "Chickpeas"
    updatedAt: string;
}

// 3. Final Output Payload to Muse
export interface Output {
    cartId: string;
    generatedAt: string;
    sourceFiles: string[];
    normalItems: Item[];
    specialtyItems: Item[];
}

// 4. OpenAI Structured Output Schema (strictly nullable for OpenAI JSON Schema rules)
export const LLMExtractedItemSchema = z.object({
    matchedPreferenceId: z.string().nullable().describe(
        "Exact UUID from the provided Known Preferences glossary if semantically identical; otherwise null."
    ),
    name: z.string().describe("Canonical singular or base retail name, e.g., 'Chickpeas', 'Avocado'"),
    baseSearchQuery: z.string().describe("Generic retail catalog query with size/form, e.g., 'Canned Garbanzo Beans 15 oz'"),
    category: z.nativeEnum(ItemCategory),
    quantity: z.number().describe("Aggregated retail count or weight needed across all recipes"),
    unit: z.nativeEnum(Unit),
    packageSize: z.number().nullable().describe("Standard retail container size if applicable, e.g., 15"),
    packageSizeUnit: z.nativeEnum(Unit).nullable().describe("Unit of packageSize, e.g., 'OZ'"),
    inferredDietaryTags: z.array(z.string()).nullable().describe("Explicit recipe mandates like 'gluten-free' or 'low-sodium'"),
    inferredFreshnessSensitive: z.boolean().describe("True ONLY if recipe explicitly requires delicate/sushi-grade/specialty freshness"),
    sourceRecipes: z.array(z.string())
});

export const LLMExtractionBatchSchema = z.object({
    items: z.array(LLMExtractedItemSchema)
});

// 5. Validation Schema for Incoming Muse Preference Updates
export const PreferencePatchSchema = z.object({
    id: z.string().optional(),
    name: z.string(),
    aliases: z.array(z.string()).optional(),
    category: z.nativeEnum(ItemCategory).optional(),
    unit: z.nativeEnum(Unit).optional(),
    packageSize: z.number().optional(),
    packageSizeUnit: z.nativeEnum(Unit).optional(),
    preferredBrands: z.array(z.string()).optional(),
    excludedBrands: z.array(z.string()).optional(),
    dietaryTags: z.array(z.string()).optional(),
    allowSubstitutions: z.boolean().optional(),
    isSpecialty: z.boolean().optional(),
    specialtyReasons: z.array(z.nativeEnum(SpecialtyReason)).optional(),
    requiredVendor: z.nativeEnum(Vendor).nullable().optional(),
    preferredInstacartStore: z.string().nullable().optional()
});

export const PreferenceUpdatePayloadSchema = z.array(PreferencePatchSchema);