import type { Config, Recipe } from "../contracts/index.js";

export const normal = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// Chilled alone can describe a retail product (e.g. yogurt). The ingredient
// and its state can appear in separate fields, such as rice and "4 cups, chilled".
export function isPreparedInput(name: string, display: string): boolean {
  const text = normal(name) + " " + normal(display);
  return (
    /\b(cooked|precooked|leftovers?|reserved)\b/.test(text) ||
    (/\bchilled\b/.test(text) &&
      /\b(rice|couscous|quinoa|pasta|noodles|grains?|chicken|turkey|beef|pork|shrimp|salmon)\b/.test(text))
  );
}

const aliasesByTool = new Map([
  ["insta pot", "instant pot"],
  ["instapot", "instant pot"],
  ["instantpot", "instant pot"],
  ["stovetop", "stove"],
  ["stove top", "stove"],
  ["cooktop", "stove"],
  ["microwave oven", "microwave"],
  ["airfryer", "air fryer"],
  ["skillet", "pan"],
  ["frying pan", "pan"],
  ["saute pan", "pan"],
  ["saucepan", "pot"],
  ["baking sheet", "sheet pan"],
  ["baking tray", "sheet pan"],
]);
export function equipment(value: string) {
  const tool = normal(value)
    .replace(/^(small|medium|large) /, "")
    .replace(/^(pots|pans|skillets|saucepans)$/, (s) => s.slice(0, -1));
  return aliasesByTool.get(tool) ?? tool;
}
// Ordinary hand utensils need no appliance setting. Never generalize an
// unknown powered tool or special-purpose cookware to a basic implement.
const basic =
  /^(?:knife|knives|chef s knife|chef knife|cutting board|chopping board|mixing bowl|serving bowl|bowl|plate|fork|spoon|wooden spoon|spatula|tongs|whisk|ladle|measuring cup|measuring spoon|peeler|can opener|colander|strainer|grater|storage container)s?$/;
const cookingTools = [
  "microwave",
  "oven",
  "air fryer",
  "stove",
  "blender",
  "grill",
  "instant pot",
  "slow cooker",
  "food processor",
  "rice cooker",
  "toaster",
  "toaster oven",
  "pressure cooker",
  "electric kettle",
  "stand mixer",
  "immersion blender",
  "waffle iron",
  "sheet pan",
  "wok",
  "dutch oven",
  "pan",
  "pot",
];
export function safeTool(tool: string) {
  const name = equipment(tool);
  return cookingTools.includes(name) ? name : "unrecognized tool";
}

const dairy =
  "dairy|milk|cream|yogurt|yoghurt|cheese|butter|whey|casein|ghee|feta|mozzarella|parmesan";
const meat =
  "meat|beef|pork|bacon|ham|chicken|turkey|lamb|veal|sausage|poultry|steak|prosciutto|gelatin";
const fish = "fish|salmon|cod|tuna|anchovy|tilapia|trout|sardine";
const shellfish =
  "shellfish|shrimp|prawn|lobster|crab|clam|mussel|oyster|scallop";
const treeNuts =
  "almond|cashew|walnut|pecan|pistachio|hazelnut|macadamia|brazil nut|pine nut";
const aliases = [
  "peanut|groundnut|arachis",
  "soy|soya|soybean|tofu|edamame|tempeh|miso|tamari",
  "egg|mayonnaise|mayo|albumen",
  "sesame|tahini",
  "garbanzo bean|chickpea|garbanzo",
  "cilantro|coriander",
  "bell pepper|capsicum",
  "aubergine|eggplant",
  "courgette|zucchini",
  "pork|ham|bacon|prosciutto",
  "beef|steak",
  "shrimp|prawn",
];
const categories = new Map(
  Object.entries({
    dairy,
    milk: dairy,
    lactose: dairy,
    meat,
    fish,
    shellfish,
    seafood: fish + "|" + shellfish,
    "tree nut": treeNuts,
    nut: treeNuts + "|" + aliases[0],
    vegetarian: [meat, fish, shellfish].join("|"),
    vegan: [meat, fish, shellfish, dairy, aliases[2], "honey"].join("|"),
    gluten:
      "wheat|gluten|barley|rye|spelt|farro|bulgur|semolina|couscous|seitan",
    wheat: "wheat|spelt|farro|bulgur|semolina|couscous|seitan",
  }),
);
const singular = (word: string) =>
  word
    .replace(/ies$/, "y")
    .replace(/(to|ch|sh)es$/, "$1")
    .replace(/([^s])s$/, "$1");
const includes = (text: string, phrase: string) =>
  (" " + text + " ").includes(" " + phrase + " ") ||
  (" " + text + " ").includes(" " + phrase + "s ") ||
  (" " + text + " ").includes(" " + phrase + "es ");

function terms(rule: string) {
  const key = singular(
    normal(rule)
      .replace(/^(no|avoid|without) /, "")
      .replace(/ free$/, ""),
  );
  const synonyms = aliases.find((group) => group.split("|").includes(key));
  return (categories.get(key) ?? synonyms ?? key).split("|").filter(Boolean);
}

export function checkInstructions(
  r: Recipe,
  config: Config,
  lunch: boolean,
  preparedNames: string[],
  report: (
    code: string,
    field: string,
    message: string,
    warn?: boolean,
  ) => void,
) {
  const instructions = normal([...r.steps, r.assembly].join(" "));
  const method = normal(r.method + " " + instructions)
    .replace(/\bmicrowave oven\b/g, "microwave")
    .replace(/\b(stove top|stovetop|cooktop)\b/g, "stove")
    .replace(/\b(instapot|instantpot|insta pot)\b/g, "instant pot")
    .replace(/\bairfryer\b/g, "air fryer");
  const available = config.equipment.map(equipment);
  for (const tool of r.equipment) {
    if (!basic.test(equipment(tool)) && !available.includes(equipment(tool)))
      report("equipment", "equipment", "Unavailable equipment: " + tool);
  }
  for (const tool of [
    "microwave",
    "oven",
    "air fryer",
    "stove",
    "blender",
    "grill",
    "instant pot",
    "slow cooker",
    "food processor",
    "rice cooker",
    "toaster",
    "pressure cooker",
  ]) {
    if (includes(method, tool) && !available.includes(tool))
      report("equipment", "steps", "Unavailable equipment: " + tool);
  }
  if (
    !config.prepSession &&
    (r.prepSession ||
      /\b(weekly prep|prep session|meal prep day|batch prep)\b/.test(method))
  )
    report("prep", "prepSession", "Dedicated preparation session is disabled.");
  if (lunch) {
    if (!r.assembly.trim())
      report("assembly", "assembly", "Include lunch assembly instructions.");
    const heat =
      /\b(microwav\w*|reheat\w*|warm\w*|heat\w*)\b/.test(method) ||
      r.equipment.map(equipment).includes("microwave");
    if (
      heat &&
      (!config.microwave ||
        !available.includes("microwave") ||
        (!method.includes("microwav") &&
          !r.equipment.map(equipment).includes("microwave")))
    )
      report("reheat", "steps", "Only enabled microwave reheating is allowed.");
    const cook =
      /\b(cook|cooking|boil|boiling|saute|sauteing|fry|frying|bake|baking|poach|steam|grill|roast|toast|sear|simmer|broil|scramble|pan fry|stir fry|preheat|stove|oven|air fryer|instant pot|raw meat|raw chicken|rice cooker|pressure cooker|slow cooker|stir frying|roasting|grilling|simmering|steaming)\b/;
    if (
      cook.test(
        method.replace(
          /\b(no cook|no cooking|without cooking|pre cooked|ready to eat)\b/g,
          "",
        ),
      ) ||
      /\b(microwave|heat) .*\b(until tender|until soft|until cooked|until done)\b/.test(
        method,
      ) ||
      r.equipment
        .map(equipment)
        .some((tool) =>
          /^(pot|pan|stove|oven|instant pot|air fryer|grill|rice cooker|slow cooker|pressure cooker|toaster|toaster oven|sheet pan|wok|dutch oven)$/.test(
            tool,
          ),
        ) ||
      /\bmicrowav\w* .*\b(raw|until cooked|until done)\b/.test(method)
    )
      report(
        "lunch-cooking",
        "steps",
        "Lunch must already be prepared or assembly-only.",
      );
  }

  const names = [...preparedNames];
  for (const line of r.lines)
    if (line.kind !== "PREPARED") names.push(line.name);
  const declared = normal(names.join(" "));
  const all = normal(
    [
      declared,
      r.title,
      method,
      r.storage,
      ...r.components.flatMap((c) => [c.name, ...c.rawNames]),
      ...r.lines.map((line) => line.display),
    ].join(" "),
  ).replace(
    /\b(gluten|dairy|egg|milk|peanut|nut|soy|wheat|lactose) free\b/g,
    " ",
  );
  const rules = [
    ...config.allergens,
    ...config.dislikes,
    ...config.restrictions,
  ];
  for (const rule of rules) {
    if (terms(rule).some((term) => includes(all, term)))
      report(
        "excluded",
        "lines",
        ("Possible conflict with household exclusion: " + rule).slice(0, 1000),
      );
  }
  if (config.allergens.length || config.restrictions.length) {
    report(
      "restriction-review",
      "lines",
      "Check labels and dietary suitability. Text matching cannot certify ingredients or cross-contact.",
      true,
    );
    if (
      /\b(sauce|mix|blend|dressing|pesto|stock|broth|bread|wrap|tortilla|seasoning|marinade|paste|curry)\b/.test(
        declared,
      )
    )
      report(
        "compound",
        "lines",
        "Confirm compound ingredients and allergens with the household.",
        true,
      );
  }
  const foods = [
    meat,
    fish,
    shellfish,
    dairy,
    ...aliases,
    "rice|pasta|flour|sugar|salt|oil|garlic|onion|tomato|potato|carrot|lettuce|spinach|lime|lemon|avocado|bean|lentil",
  ];
  for (const food of new Set(foods.join("|").split("|"))) {
    if (
      includes(instructions, food) &&
      !terms(food).some((name) => includes(declared, name))
    )
      report(
        "undeclared",
        "steps",
        "Check missing ingredient in instructions: " + food,
        true,
      );
  }
}
