/// <reference lib="dom" />
import { PDFDocument } from "pdf-lib";
import { chromium, type Page } from "playwright";
import { fontCss } from "./fonts.js";
import { loadApprovedWeek } from "./index.js";
import { renderCardsHtml } from "./template.js";

type Snapshot = ReturnType<typeof loadApprovedWeek>;

async function printCard(page: Page, cards: Snapshot["cards"], slotId: string) {
  await page.setContent(renderCardsHtml(cards, { slotId }));
  await page.addStyleTag({ content: fontCss });
  for (const layout of ["standard", "compact", "flow"] as const) {
    const fitsWidth = await page.evaluate(async (variant) => {
      const card = document.querySelector("article")!;
      card.className = variant;
      // Force style resolution before waiting for any newly used font faces.
      card.getBoundingClientRect();
      await document.fonts.ready;
      return card.scrollWidth <= card.clientWidth;
    }, layout);
    if (!fitsWidth && layout !== "flow") continue;
    if (!fitsWidth) throw Error("Recipe exceeds printable width");

    // Measure the actual paginated result, including Chromium's break rules.
    const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    const pdf = await PDFDocument.load(bytes);
    if (pdf.getPageCount() === 1 || layout === "flow")
      return { slotId, layout, bytes, pdf };
  }
  throw Error("No printable layout");
}

// No filesystem output here. Phase 4 will stage and release the complete set.
export async function renderApprovedWeek(start: string) {
  const { cards, ...identity } = loadApprovedWeek(start);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      offline: true, serviceWorkers: "block",
      viewport: { width: 700, height: 950 }, // Letter minus CSS margins at 96 dpi
    });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    await page.emulateMedia({ media: "print" });
    const weekly = await PDFDocument.create();
    const individuals = [];
    for (const { slot } of cards) {
      const { pdf, ...card } = await printCard(page, cards, slot.id);
      const pages = await weekly.copyPages(pdf, pdf.getPageIndices());
      for (const sheet of pages) weekly.addPage(sheet);
      individuals.push(card);
    }
    return { ...identity, individuals, weekly: await weekly.save() };
  } finally {
    await browser.close();
  }
}
