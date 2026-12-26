# Recipe cards for Muse-approved meal plans

Phases 1–5 are implemented. Automatic delivery is opt-in. See the [Muse operator guide](muse-meal-planner.md#recipe-card-delivery) for rollout and recovery.

## Outcome

Generate a printable US Letter PDF for each scheduled meal and one combined weekly PDF, in schedule order. Use one typography-only HTML/CSS template with embedded local fonts, rules, spacing and numbered instructions. Exclude all images, icons, emoji, external assets and AI calls. Keep the existing recipe schema and grocery workflow intact.

**Only a recorded Muse approval for the exact plan revision permits rendering.** This applies to automatic runs, manual exports and retries. Drafts, vetoes, replacement choices, scheduled planning and dry runs never trigger a PDF. A replacement needs its own explicit approval.

The [Muse contract](muse-meal-planner.md) distinguishes approval from cart publication. The [planner integration](../src/meal-planner/integration/index.ts) saves the accepted event before building the cart. Use that durable save as the eligibility boundary. A grocery failure must leave the approved plan eligible. Publication alone cannot substitute for approval evidence.

## Phase 1 — Verify approval and select the recipe data

Implemented in [the recipe card loader](../src/recipe-cards/index.ts). Call `loadApprovedWeek("YYYY-MM-DD")` from a trusted checkout with access to `origin`. The loader resolves the remote default branch tip and reads its committed planner state. Fetch the current commit before running. Local changes and Muse view files cannot authorize exports. The returned snapshot contains `start`, `planId`, `revision`, `digest` and ordered `cards` with a slot and recipe each.

Run `node --import tsx --test tests/planner/recipe-cards/*.test.mjs tests/planner/integration/lifecycle.test.mjs` for the approval and recovery checks.

- Trace the [authenticated Muse dispatch](../src/meal-planner/integration/auth.ts) through review and persistence. Reuse the existing review schema and digest function. Read the trusted default-branch planner state for the requested week. Never accept a caller-supplied recipe, view file, approval flag or raw dispatch as authorization.
- Require an accepted approval in the review event history matching the current plan ID, revision and recomputed digest. Reject pending options, vetoes, missing or inconsistent records and superseded revisions. Preserve the planner's cutoff for accepting decisions. A later export of a valid published approval does not require a new decision.
- Return an approved snapshot with ordered slots and recipes. Join meals to week slots by ID, reject missing or duplicate matches, and keep repeated meals on their scheduled dates.
- Cover these rules with synthetic review fixtures. Use synthetic data throughout development. Never use a live draft for a PDF test.

**Done when** tests accept approved and subsequently published reviews, including approval followed by grocery failure, and reject every ineligible case before any browser launch or output write.

## Phase 2 — Build the printable HTML and CSS

Implemented in [the template](../src/recipe-cards/template.ts), [formatter](../src/recipe-cards/formatter.ts) and [print stylesheet](../src/recipe-cards/styles.css). Preview the synthetic short, prep, leftover and long examples by opening the HTML file produced by this command.

```sh
node --import tsx scripts/preview-recipe-cards.mjs > /tmp/nourish-preview.html
```

The preview reads no planner data. The long example deliberately repeats steps to exercise pagination. For approved exports, pass the entire snapshot's cards to `renderCardsHtml(cards, { slotId, layouts })` so a single meal can resolve prepared ingredients from earlier meals. Omit `slotId` for the weekly document. The optional layout map uses slot IDs and supports `standard`, `compact` and single-column `flow`. The HTML preview uses local system fonts. The PDF renderer embeds the pinned fonts and selects layouts automatically.

- Add a formatter and a single reusable template under `src/recipe-cards/`. Use the [recipe contract](../src/meal-planner/contracts/index.ts) directly. Escape all dynamic text and preserve quantities, units, step order and cooking instructions.
- Put the date, meal, title, cuisine, method, servings, active time and total time in the header. Verify the calorie basis before labeling it. Include nutrition attribution.
- Group ingredient display strings by purchase, pantry and prepared items. Show equipment alongside ingredients and numbered steps in a wider column. Include prep designation, component yields and reservations, assembly and storage where relevant. Omit empty sections.
- Set print margins, font sizes and line spacing in CSS. Start with one page per meal. Provide a compact variant and readable continuation pages for long recipes. Keep headings with their content and never clip text.

**Done when** HTML previews of synthetic short, long, prep and leftover meals are legible in grayscale, contain every required field and display markup-like recipe text literally. Review the layout before adding PDF generation.

## Phase 3 — Render and verify PDFs locally

Implemented in [the PDF renderer](../src/recipe-cards/pdf.ts). Install dependencies and the Playwright 1.56.1 Chromium 141 headless shell, then run the synthetic PDF checks.

```sh
npm ci
npx playwright install --only-shell chromium
node --import tsx --test tests/planner/recipe-cards/*.test.mjs
```

On Linux CI use `npx playwright install --with-deps --only-shell chromium`. Tests use a temporary local Git remote. Live calls to `await renderApprovedWeek(start)` need access to origin for the Phase 1 approval check. Chromium runs offline after that check. The function returns the snapshot identity, ordered `individuals` with `slotId`, `layout` and PDF `bytes`, and the combined `weekly` bytes. No files are released in this phase.

The [font loader](../src/recipe-cards/fonts.ts) embeds Fontsource Noto Sans and Noto Serif subsets from the locked npm packages. Both include SIL Open Font License 1.1 terms in their LICENSE files. The renderer waits for fonts, checks width and prints in memory to measure actual pagination. If standard and compact layouts both overflow, it uses the multi-page flow layout. The weekly PDF copies the selected pages in order. Compare extracted text and positions on the same platform, since metadata can vary.

- Pin Playwright and its matching Chromium build. Bundle licensed fonts, block network requests and wait for fonts before measuring print layout. Reuse one browser per batch and close it on errors.
- Route all exports through the phase 1 check. Render the individual cards and weekly document from the same HTML sections. Start each meal on a fresh page. Detect overflow and apply the phase 2 fallback before writing.
- Add PDF tests using synthetic approved snapshots. Check page dimensions, extracted text, step order, page boundaries, missing glyphs and unexpected blank pages. Inspect a printed sample. Compare layout and content across runs, allowing PDF metadata to vary.

**Done when** the same input produces consistent prints offline, long recipes retain their final instructions and storage notes, and an ineligible plan produces zero PDFs.

## Phase 4 — Package exports and retries

Implemented in [the exporter](../src/recipe-cards/export.ts) and [CLI](../scripts/recipe-cards.mjs). Use Node 22.13 or newer with built-in SQLite and complete the Phase 3 installation first. From a trusted checkout, fetch the latest default branch and supply the approved week start. For example, if Muse approved the week starting December 28, 2026, run

```sh
git fetch origin
npm run cards -- --week 2026-12-28
```

The command prints the directory containing `weekly-recipes.pdf`, `<slot-id>.pdf` for each scheduled meal, and `manifest.json`. The manifest lists the slots in print order and SHA-256 checksums of all PDFs. The template version hashes the formatter, template and stylesheet. The renderer version also covers the PDF code, embedded font data, Playwright, browser build metadata and PDF library.

Retry with the same command. An SQLite transaction serializes exports for each week in this checkout. The lock is released on process exit and the next authorized run clears leftover staging files. Some Node versions print an experimental SQLite warning. Verified exports skip Chromium. Missing or damaged files trigger a complete rebuild in staging. Only a verified set with a fresh, matching approval can be renamed into place. Earlier versions remain on disk. If the branch advances and its commit is unavailable locally, fetch again before retrying.

Run `node --import tsx --test tests/planner/recipe-cards/export.test.mjs` to exercise the CLI, concurrency, recovery and approval changes using a temporary local Git remote.

- Add `npm run cards -- --week YYYY-MM-DD` for authorized exports. Resolve the week from trusted state and recheck approval before releasing files. Provide no force or draft mode.
- Stage files under a temporary directory. Publish a complete set under `data/recipe-cards/<week>/<plan-digest>/<renderer-version>/` with `weekly-recipes.pdf`, one PDF per validated slot ID and a manifest. Keep generated files out of source control.
- Record plan ID, revision, digest, template and renderer versions, slot order and file checksums. Reuse a verified complete set. Rebuild missing or corrupt outputs. Include font and browser changes in renderer versioning.
- Serialize concurrent exports for the same key. Discard stale or failed staging runs and preserve the last complete set. Never call the planner, build a cart or mutate approval state during a retry.

**Done when** duplicate requests reuse a complete export, interrupted runs recover cleanly, and a changed revision cannot release stale files.

## Phase 5 — Automate delivery after Muse approval

Implemented in the [planner](../.github/workflows/meal-planner.yml), [reusable delivery workflow](../.github/workflows/recipe-cards.yml) and [artifact checks](../src/recipe-cards/delivery.ts). The approval checkpoint emits the week, plan ID, revision and digest after a successful push. The dependent job checks for that signal even on planner failure. Canceled runs require a manual retry. The planner lock covers only the planning job. Automatic and manual exports share a per-week delivery lock.

The job checks the default branch, repository visibility, public download consent and retention settings, then searches the [GitHub artifact API](https://docs.github.com/en/rest/actions/artifacts) for the export key. Only unexpired archives from the default branch and expected workflow runs qualify. The job validates the downloaded manifest and all PDF checksums in a temporary directory before deciding whether Chromium is needed. A failed API request stops delivery. A missing, expired or invalid archive triggers a Phase 4 export. Uploads contain only the verified output directory and expire after seven days. The workflow receives no model credentials.

Run `node --import tsx --test tests/planner/integration/lifecycle.test.mjs tests/planner/recipe-cards/delivery.test.mjs` for synthetic checkpoint, grocery failure, retry and cross-run verification tests. These tests require the Phase 3 browser, Python 3 and zip. Live delivery requires deployment and the [repository rollout checks](muse-meal-planner.md#recipe-card-delivery).

- Connect a separate read-only rendering job to the [meal planner workflow](../.github/workflows/meal-planner.yml). Pass the week and approval identity only after a newly accepted Muse approval is persisted. Preserve that signal if subsequent grocery work fails. Run the dependent job even on grocery failure when the signal exists. Skip all other planner actions.
- Fetch fresh trusted state and verify the signaled identity again. Use the phase 4 export path. Keep browser installation, rendering errors and retries separate from cart publication. Supply no model credentials to the renderer.
- Upload the completed set as a GitHub Actions artifact. Public repositories require explicit opt-in through `RECIPE_CARDS_ALLOW_PUBLIC=true`. Verify access and retention before rollout. Check existing artifacts by export key across fresh runners and retry only missing or invalid sets. Document retrieval, expiry and a manual week-only retry in the Muse guide. Direct downloads inside Muse are separate integration work.
- Exercise the workflow with synthetic state and a stub grocery service before enabling real runs. Verify no output from a draft, veto, selection, rejected approval or replay. Approve the replacement and confirm only its cards appear. Simulate failures in each job independently.

**Done when** one accepted Muse revision yields one accessible set, grocery and PDF failures can be recovered independently, and operators can disable rendering without disabling meal planning.
