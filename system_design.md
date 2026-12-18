## BRAIN TYPES

```typescript
// 1. Broad grocery departments for store mapping & organization
enum ItemCategory {
    Fresh = "FRESH",             // Produce, fresh herbs
    MeatSeafood = "MEAT_SEAFOOD",// Butcher, poultry, fish
    DairyEggs = "DAIRY_EGGS",    // Milk, cheese, yogurt, eggs
    Bakery = "BAKERY",           // Bread, pastries, tortillas
    Pantry = "PANTRY",           // Canned goods, grains, spices, oils
    Frozen = "FROZEN",           // Frozen veggies, meals, ice cream
    Beverages = "BEVERAGES",     // Water, juice, coffee, tea
    Other = "OTHER"              // Household, miscellaneous
}
```

```typescript
// 2. Standardized retail units (ChatGPT Step 3: Normalize units)
enum Unit {
    // Weight
    Ounce = "OZ",
    Pound = "LB",
    Gram = "G",
    Kilogram = "KG",

    // Volume
    FluidOunce = "FL_OZ",
    Milliliter = "ML",
    Liter = "L",
    Gallon = "GAL",
    Quart = "QT",
    Pint = "PT",

    // Retail Packaging / Discrete Counts
    Count = "COUNT",     // Individual items (e.g., 3 avocados)
    Can = "CAN",         // Standard cans (usually paired with packageSizeOz)
    Jar = "JAR",
    Bottle = "BOTTLE",
    Box = "BOX",
    Bag = "BAG",
    Bunch = "BUNCH",     // e.g., cilantro, green onions
    Pack = "PACK"
}
```

```typescript
// 3. Reasons an item must bypass standard cheapest-price routing
enum SpecialtyReason {
    RequiresFreshness = "REQUIRES_FRESHNESS",       // e.g., delicate produce, sushi-grade fish
    HigherQuality = "HIGHER_QUALITY",               // e.g., organic, grass-fed, artisanal
    StoreExclusive = "STORE_EXCLUSIVE",             // Only carried at a specific grocer (e.g., Sprouts/Costco via Instacart)
    DietaryRestriction = "DIETARY_RESTRICTION",     // Strict gluten-free, vegan, allergen-safe brands
    BrandMandate = "BRAND_MANDATE"                  // User strictly refuses generic/store-brand substitutes
}
```

```typescript
// 4. Supported vendors connected to Muse
enum Vendor {
    Walmart = "WALMART",
    Instacart = "INSTACART"
}
```

```typescript
// 5. Core Item Definition
interface Item {
    id: string;                          // Unique UUID for tracking across Brain & Muse UI
    name: string;                        // Normalized base item (e.g., "Chickpeas")
    searchQuery: string;                 // Optimized catalog string (e.g., "Organic Canned Garbanzo Beans 15 oz")
    category: ItemCategory;              // Step 1: Categorization
    
    // Quantity & Sizing (Step 2 & 3: Deduplication & Unit Normalization)
    quantity: number;                    // Aggregated count needed (e.g., 2)
    unit: Unit;                          // Normalized unit (e.g., Unit.Can)
    packageSize?: number;                // Target retail container size (e.g., 15)
    packageSizeUnit?: Unit;              // Unit of the container (e.g., Unit.Ounce)

    // Preferences from Brain Database (Step 5)
    preferredBrands?: string[];          // Ordered by priority from Brain DB
    excludedBrands?: string[];           // Blacklisted brands
    dietaryTags?: string[];              // e.g., ["organic", "low-sodium", "gluten-free"]
    allowSubstitutions: boolean;         // Passed to Muse UI (Edge Step 7)

    // Specialty & Store Routing Flags (Step 4 & Edge Step 6)
    isSpecialty: boolean;                // True if item belongs in Output.specialtyItems
    specialtyReasons?: SpecialtyReason[];// Why it was flagged as specialty
    requiredVendor?: Vendor;             // Forces Muse to buy from Walmart or Instacart (overrides cheapest-price logic)
    preferredInstacartStore?: string;    // Optional hint if Instacart is required (e.g., "Sprouts", "Whole Foods")

    // Traceability
    sourceRecipes?: string[];            // Helps user see why an item is in the cart during Muse review
}
```

```typescript
// 6. Final Payload sent from ChatGPT Brain -> Edge Device (Muse)
interface Output {
    normalItems: Item[];                 // Eligible for Walmart vs. Instacart price optimization
    specialtyItems: Item[];              // Locked to higher quality / specific vendor rules
}
```

## BRAIN - ChatGPT

1. Categorize items: ItemCategory
2. Deduplicate items
3. Normalize units: Unit
4. Separate specialty items
5. Applies item preference
6. Outputs structured JSON

## BRAIN DATABASE

1. Item[]

## EDGE DEVICE - Muse

1. Receives JSON input
2. Queries both Walmart & Instacart
3. Creates optimized list by item price
4. Calculates delivery cost for all three options
5. Compares total price for all three options
6. Selects cheapest total price - unless specialty items require multistore
7. Present selected option to user - allow substitutions and option selection
