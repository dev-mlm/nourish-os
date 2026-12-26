import { readFileSync } from "node:fs";
import { escapeText as text, formatCard, type Card } from "./formatter.js";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
type Layout = "standard" | "compact" | "flow";

function section(title: string, lines: string[], tag: "ul" | "ol" = "ul") {
  if (!lines.length) return "";
  return `<section><h2>${text(title)}</h2><${tag}>${lines.map(
    (line) => `<li>${text(line)}</li>`,
  ).join("")}</${tag}></section>`;
}

function note(title: string, content: string) {
  return content.trim()
    ? `<section><h2>${text(title)}</h2><p>${text(content)}</p></section>` : "";
}

function article(card: Card, names: Map<string, string>, layout: Layout) {
  const { slot, recipe: r } = card;
  const { date, groups, components } = formatCard(card, names);
  // generation/index.ts specifies kcal per person eating now, excluding extras.
  const stats = [
    ["Servings", r.servings],
    ["Active", r.activeMinutes + " min"],
    ["Total", r.totalMinutes + " min"],
    ["Est. per person", r.calories + " kcal"],
  ];
  return `<article class="${text(layout)}">
    <header>
      <div class="folio"><strong>Nourish OS</strong><span>${text(date)}</span></div>
      <div class="meal">${text(slot.meal)}${r.prepSession ? " &nbsp; / &nbsp; Meal prep" : ""}</div>
      <h1>${text(r.title)}</h1>
      <p class="subtitle">${text(r.cuisine)} &nbsp; / &nbsp; ${text(r.method)}</p>
      <dl>${stats.map(([key, value]) =>
        `<div><dt>${text(String(key))}</dt><dd>${text(String(value))}</dd></div>`
      ).join("")}</dl>
    </header>
    <div class="columns">
      <aside>${Object.entries(groups).map(([k, v]) => section(k, v)).join("")}</aside>
      <div class="directions">
        ${section("Instructions", r.steps, "ol")}
        ${section("Batch preparation", components)}
        ${note("Assembly", r.assembly)}
        ${note("Storage", r.storage)}
      </div>
    </div>
    <footer>Nutrition source &nbsp; / &nbsp; ${text(r.nutritionSource)}</footer>
  </article>`;
}

// Supply the whole schedule for component lookup even for a single-card print.
export function renderCardsHtml(
  schedule: readonly Card[],
  options: { slotId?: string; layouts?: ReadonlyMap<string, Layout> } = {},
) {
  const names = new Map(schedule.flatMap(({ recipe }) =>
    recipe.components.map((c) => [c.id, c.name] as const)));
  const cards = schedule.filter(({ slot }) =>
    options.slotId === undefined || slot.id === options.slotId);
  if (!cards.length) throw Error("No scheduled cards selected");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Nourish OS recipe cards</title><style>${css}</style></head>
    <body>${cards.map((card) => article(card, names,
      options.layouts?.get(card.slot.id) ?? "standard")).join("")}</body></html>`;
}
