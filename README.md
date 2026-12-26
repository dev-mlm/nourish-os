# Grocery Brain for nourish-os

## ✅ To Do

> **Status:** Core pipeline proven end to end (Dec 23, 2026 dry run: meal plan → GitHub Actions → cart JSON in Git → Walmart cart built by Muse). What remains is turning the dry run into a weekly routine.

### Run the weekly planner manually

Follow [one-time setup](#weekly-meal-planner), then choose **Actions → Weekly meal planner → Run workflow → run-now** on the default branch. Leave `PLANNER_AUTO_ENABLED` unset until you want automatic generation. This runs the real planner and waits for approval through [Muse](docs/muse-meal-planner.md).

### 🛒 Store & checkout

- [ ] **Choose the default store** — Walmart, Instacart, or split by item type; confirm delivery vs. pickup and the delivery address/window Muse should price against.
- [ ] **Route specialty items** — decide where `specialtyItems` go (e.g. a named Instacart store) since the dry run had none and that path is untested.
- [ ] **Set the approval flow** — Muse builds the cart automatically but never checks out without explicit approval; decide how long a built cart stays valid before prices/stock need a refresh.

### 🧠 Preferences & data

- [ ] **Seed `data/preferences.json`** — it is still `[]`; add the brands, dietary rules, substitution policy, and vendor locks that make carts match how we actually shop.
- [ ] **Decide how preference updates flow** — `sync-preferences.yml` only triggers on `repository_dispatch`, which Muse cannot send; either keep a separate credential for dispatches or have Muse write `data/preferences.json` directly with approval.
- [ ] **Plan data retention** — how long meal plans and `data/output/history/` snapshots accumulate before pruning.

### 🔧 Housekeeping

- [ ] **Failure alerting** — decide how a failed Actions run (bad plan, OpenAI error, push race) surfaces instead of silently producing no cart.
- [ ] **Watch OpenAI cost** — manual processing calls `gpt-5.4-mini` per run and retries can reprocess; confirm the per-run cost is acceptable at weekly cadence.

---

Grocery Brain turns meal plans into shopping carts for Muse. OpenAI extracts ingredients, combines quantities and matches aliases. TypeScript applies saved brand, dietary and vendor preferences and separates regular items from specialty items. Muse reads the resulting cart from Git on a schedule and builds the store cart from it.

## Repository structure

```text
nourish-os/
├── .github/workflows/
│   ├── meal-planner.yml
│   ├── planner-tests.yml
│   ├── brain-pipeline.yml
│   └── sync-preferences.yml
├── data/
│   ├── meal-planner/
│   ├── meal-plans/
│   ├── preferences.json
│   └── output/
│       ├── latest_cart.json
│       └── history/              # Created on first generation
├── scripts/                      # Workflow helpers
├── src/
│   ├── meal-planner/
│   ├── run-brain.ts
│   ├── schema.ts
│   └── sync-preferences.ts
├── tests/
├── package.json
├── package-lock.json
└── tsconfig.json
```

## Local setup

Use Node.js 22 and npm. Set `GITHUB_OWNER` to the GitHub account or organization that owns the repository. Run all application commands from the repository root.

```bash
git clone "https://github.com/${GITHUB_OWNER}/nourish-os.git"
cd nourish-os
npm ci
npm run typecheck
node --test tests/*.test.mjs
```

Preserve the tracked `data/preferences.json` and `data/output/latest_cart.json` during setup. The initial cart may be empty until the first successful generation.

### Run locally

These commands update local data files. Use a disposable checkout for experiments. Neither command commits a cart.

1. Create the two example meal plans below or substitute your own existing paths. Export `OPENAI_API_KEY` in the shell. The processor sends the plans and a preference glossary to OpenAI and may incur charges. Separate paths in `MEAL_PLAN_FILES` with newlines.

```bash
MEAL_PLAN_FILES="$(printf '%s\n' 'data/meal-plans/week.md' 'data/meal-plans/snacks.txt')" npm run brain
```

2. To apply preference changes locally, provide an array of patches matching [the preference schema](src/schema.ts). Each entry needs a name.

```bash
PREFERENCE_UPDATES='[{"name":"Chickpeas","aliases":["Garbanzo Beans"],"requiredVendor":"INSTACART"}]' npm run sync-prefs
```

## Configure GitHub Actions

Enable Actions and put the workflow files on the default branch so manual runs and Muse dispatches are available. Ensure the selected branch also contains the workflow and its helpers. The publication workflows request `contents: write` through GitHub's automatic `GITHUB_TOKEN`. Check repository permissions and branch rules before relying on direct bot pushes.

Configure repository secrets under **Settings → Secrets and variables → Actions**.

| Secret | Use |
| --- | --- |
| `OPENAI_API_KEY` | Required for meal plan processing. |

Muse reads the latest committed cart from Git on its scheduled check. Use a separate GitHub credential for dispatches from Muse.

## Process Meal Plan

Push a meal plan such as `data/meal-plans/week.md` to a branch. [Process Meal Plan](.github/workflows/brain-pipeline.yml) runs for branch pushes matching `data/meal-plans/**`. It compares the entire push, selecting added and modified files and rename destinations. A new branch is compared against an empty tree, so all eligible plans can be included. Deletions and `.gitkeep` placeholders are ignored. Use regular files without symbolic links.

To process one existing plan, go to **Actions → Process Meal Plan → Run workflow**, select a branch, enter the required `meal_plan` string (for example, `data/meal-plans/week.md`) and run the workflow.

The job processes selected files together from the latest target branch. An empty selection skips generation and commit. For a new cart, the job checks its ID and matching history snapshot, then commits the following files to the triggering branch:

- `data/output/latest_cart.json` with the cart ID, generation time, source files and item lists.
- `data/output/history/YYYY-MM-DD_<first eight characters of cartId>.json` with the same contents.
- `data/preferences.json` if the processor learned new preferences.

After a successful push, the published cart waits in Git until Muse's next scheduled check reads it and builds the store cart. Check the cart ID against Muse's records before retrying. Muse can retrieve the saved cart from Git without generating another one.

## Update Brain Preferences

[Update Brain Preferences](.github/workflows/sync-preferences.yml) handles a `repository_dispatch` of type `muse-preference-update` on the default branch. The job applies the `client_payload.updates` array and commits only changed preferences. Aliases are merged. Send `null` to clear a `requiredVendor` or `preferredInstacartStore` lock.

On Muse, store a fine-grained GitHub token scoped to `nourish-os` with **Contents → Read and write** as `MUSE_GITHUB_PAT`. Set `GITHUB_OWNER` as above. This example sends a real update.

```bash
curl --fail-with-body -X POST "https://api.github.com/repos/${GITHUB_OWNER}/nourish-os/dispatches" \
  -H "Accept: application/vnd.github+json" \
  -H "Authorization: Bearer $MUSE_GITHUB_PAT" \
  -H "Content-Type: application/json" \
  -d '{
    "event_type": "muse-preference-update",
    "client_payload": {
      "updates": [
        {
          "name": "Chickpeas",
          "aliases": ["Garbanzo Beans", "Ceci Beans"],
          "preferredBrands": ["Eden Organic"],
          "allowSubstitutions": false,
          "isSpecialty": true,
          "specialtyReasons": ["BRAND_MANDATE"],
          "requiredVendor": "INSTACART",
          "preferredInstacartStore": "Sprouts"
        }
      ]
    }
  }'
```

## Concurrent writes and recovery

The legacy manual and preference workflows can update preferences. Each attempt starts from the latest remote branch in a clean runner checkout, regenerates the cart or reapplies the original updates, commits as a bot and pushes normally. If a push fails and the branch has advanced, the job waits briefly and retries, up to three attempts total. No force pushes are used. Reprocessing can incur additional model charges. Event ordering and exactly-once processing are not guaranteed.

For a failed write, inspect the failed Actions step and the target branch's recent commits. Verify whether the intended change landed, then check branch rules, token permissions, input validity and competing updates. Once the cause is resolved, use **Re-run failed jobs** for a still-current event or submit a corrected dispatch or manual plan. Avoid replaying an old patch over newer preferences.

## Weekly meal planner

### Activation

1. Use trusted writers. In a public repository, committed settings, feedback, meal plans and cart data are public. Use only data you intend to share. See [recipe card delivery](docs/muse-meal-planner.md#recipe-card-delivery) for the separate public download setting. From the project root after `npm ci`, copy [config.example.json](data/meal-planner/config.example.json) to `data/meal-planner/config.json`. The example household size, meal choices, calorie targets and 10% tolerance are illustrative. Edit them before use. Run `npm run planner -- dry-run` locally to validate settings and inspect dates, slots and eligibility without a key, writes or network calls.
2. Deploy the code, workflows and reviewed settings on the default branch. Allow the planner job to write contents directly to that branch. Set the Actions secret `OPENAI_API_KEY`. Confirm current [GPT-5.4 mini pricing](https://developers.openai.com/api/docs/models/gpt-5.4-mini), account access, standard global processing and the desired cap first.
3. Connect an authenticated household UI using the [Muse client guide](docs/muse-meal-planner.md). Provision a dedicated server-side dispatch credential restricted to this repository with Contents read and write. Set Actions variable `MUSE_ACTOR_ID` to its numeric GitHub sender ID. GitHub controls who can dispatch, and the workflow checks repository, branch and actor. Protect the credentials, workflow definitions and state from untrusted writers. Muse must poll views, deliver notifications, collect decisions, reconcile acknowledgements and request feedback.
4. Set the Actions repository variable `PLANNER_ENABLED=true` for the planner and Muse. **Leave `PLANNER_AUTO_ENABLED` unset or set it to `false` for manual testing.** Scheduled jobs skip before checkout. Existing deployments also need to opt in to scheduled runs.

### Run a real week on demand

Open **Actions → Weekly meal planner → Run workflow**, select the default branch and choose **run-now**. This works outside the normal generation window and can incur real API charges. It creates a draft for the next week still open for review. A repeat run leaves the current review or published cart intact. If you prefer the GitHub CLI, run `gh workflow run meal-planner.yml -f operation=run-now`.

Check the draft under `data/meal-planner/views/` and verify Muse displays it. Try a veto, select a replacement and explicitly approve the new revision. Verify the published status and matching cart ID in `data/output/latest_cart.json`. This is the real cart feed, so a connected Muse instance may build a store cart. Checkout remains a separate decision.

Set **`PLANNER_AUTO_ENABLED=true`** when ready for scheduled checks. Set it back to `false` to pause them while keeping manual runs and Muse decisions available. Setting `PLANNER_ENABLED=false` stops all planner jobs including Muse events. Neither switch cancels jobs already running or changes the separate manual grocery workflow.

**dry-run** checks dates and eligibility without calling OpenAI. **tick** manually performs the same due check and view refresh as a scheduled job, including week-end feedback reminders. It can generate a draft when due. Feedback can still be submitted on published plans with scheduling off. Use **regenerate** and **recover** only as described below.

For a troubleshooting run, check **Save a redacted diagnostic report if the planner fails** under **Run workflow**. This option defaults to off and leaves the operation, API charges, and publication rules unchanged. To enable reports for authorized Muse dispatches, set the GitHub Actions repository variable `PLANNER_MUSE_DIAGNOSTICS` to `true`. Remove it or set it to `false` to disable reports. Scheduled runs never enable diagnostics.

If the authorized planner throws, download **planner-diagnostics-<run ID>-<attempt>** from **Actions → failed run → Artifacts** within three days. Unzip it and share `planner-diagnostics.json` alongside the failed step log. The report includes batch attempts, slot mismatches, request IDs, budget and token counts, validation codes, recipe groups and versions, and available failure locations. Validation slot indices start at zero. Equal group numbers within a validation pass mean the meals share a recipe ID. For grocery unit splits and quantity errors, the report includes the affected ingredient name (up to 80 characters), requested units, preferred unit and package unit. Review ingredient names before sharing. It omits prompts, model responses, recipe instructions, credentials and raw exception messages. It is written outside the checkout. Successful runs, setup or authorization failures, cancellations and runner timeouts may have no report.


### Settings and timing

Weekdays use Sunday 0 through Saturday 6. Include only selected days and meals in `schedule`. Each meal value and each entry of `snacks` is a per-person calorie target for everyone. An empty snack array means zero snacks. Tolerance is a fraction. Use `random` for cuisine variety. List exclusions explicitly. Set `microwave` false when the equipment is unavailable. Specify `shoppingDate` as a one-time ISO date after generation and by week start. Remove it after publication for the next cycle.

The workflow checks every 15 minutes. By default a draft is due Saturday at 04:00 America/Denver for Sunday shopping and a Monday start. A delayed tick can start within 24 hours of the trigger, before shopping day begins locally. GitHub scheduling can be delayed. DST gaps shift forward and repeated times use the first occurrence. Approval expires at the beginning of shopping day. No timeout grants approval. The next tick after seven days from week start at 00:00 UTC exposes the feedback reminder. Missing feedback has no effect on eligibility.

### Recipe identity and repetition

The planner assigns recipe IDs and versions locally after ingredient assembly. New recipes start at version 1 with an ID derived from the exact recipe content. Returning to identical content reuses its known ID and version. A repair to an existing dish receives the next unused version. Replacements, distinct variations and adaptations of a favorite get separate identities unless they match an existing recipe. Saved favorites and prior approvals remain unchanged.

Matching breakfasts and snacks are generated once when the meal type, calorie target, title and description agree and neither slot has prepared-food dependencies. Each scheduled occurrence still contributes its own groceries. A veto changes only the chosen slot and its dependents. Dinner uniqueness and the history cooldown are checked independently.

The first state write indexes existing recipes from reviews and favorites. The local `recipeVersions` index in `data/meal-planner/state.json` keeps IDs, versions and content fingerprints across regeneration. It is excluded from model requests. Preserve it with the rest of planner state.

### Ingredient reuse and equipment

The coordination step schedules extra cooked portions before recipe writing. Each batch has measured raw inputs, a cooked yield and a portion for each consumer on the following local calendar day. The planner counts the raw inputs once and derives the reserved total and prepared lines. Ordinary cooking uses no reservation. The planner rejects same-meal references, skipped-day reuse and allocations above the yield. Repairs preserve valid reservations or request standalone meals when a dependency is broken. Replacements preserve the scheduled links and quantities.

Basic utensils such as knives, cutting boards, mixing bowls and measuring cups are assumed available. List cookware and appliances in `equipment`. A skillet counts as a pan and a saucepan as a pot. Specialized equipment still requires explicit configuration. Lunch may use an enabled microwave for reheating only.

The Actions log identifies rejected allocations and validation issues before repairs. It includes slot and component IDs, units, quantities and recognized equipment names. Unknown tool descriptions are redacted. Each response can receive one metered corrective retry for a slot or allocation mismatch. Failed checks still block review and publication.

### Costs, safety and estimates

The planner generates a menu, coordinates reuse and requests recipes in groups of up to 12. It runs independent checks and at most two repair rounds. One paid generation attempt per plan week can start automatically. A veto requests up to two alternatives. Each option includes affected meals and is validated before display. Selection creates a new revision. Only explicit approval of the exact plan ID, revision and digest can publish.

The default USD 10 ceiling covers planner model calls for one local plan start date, including manual regenerations, options and repairs. The [meter](src/meal-planner/integration/meter.ts) pins the model choice and standard rates of USD 0.75 input and USD 4.50 output per million tokens. It reserves the full 400,000 token context as input plus the request output limit before calling OpenAI. It settles using reported tokens with no cache discount. Ambiguous failures retain the reservation. SDK retries are disabled. Unknown models fail closed. Recheck prices before enabling and when provider terms change. The cap assumes those rates and excludes taxes, unrelated usage and the separate legacy manual grocery workflow. Generated carts are calculated locally without further model charges.

The optional `groceryUSD` target is an advisory ingredient budget. Null leaves it unset and zero is explicit. For independent estimates supply `data/meal-planner/evidence.json` as an array of records matching this illustrative shape. Use null for unknown figures.

```json
[{"name":"example","unit":"G","kcalPerUnit":null,"usdPerUnit":null,"freshDays":null,"source":"example only"}]
```

Evidence matches the ingredient name and canonical unit. Estimates allocate batch energy by cooked yield and omit package rounding from cost. Review unverified calories, freshness and waste warnings. English ingredient and instruction checks cannot certify allergens or detect every conflict. Check labels and restrictions before approving. Assumed staples do not imply available stock. Generated carts group aliases and convert compatible mass or US liquid units, rounding package counts up after aggregation. Unknown items start in OTHER. When no known conversion exists, Muse receives separate cart lines for the same ingredient with distinct IDs and source recipes, for example 16 OZ and 2 COUNT of carrots. These amounts are additive. The planner keeps one preference per ingredient and applies package sizes only to compatible lines. Ambiguous aliases, pantry conflicts and incomplete package sizes still block publication.

### State and recovery

- `data/meal-planner/state.json` holds v1 reviews, accepted events, published recipe versions, raw feedback, favorites and completion records. History uses four to six prior calendar weeks. Favorites retain exact recipes beyond the history window. Substitutions and waste inform suggestions only. Views, pantry sidecars and spend ledgers live beside state under `views/`, `pantry/` and `spend/`, each keyed by week start. Keep sensitive data out of public repositories. Git retains past versions. OpenAI receives settings, relevant history, recipes and feedback summaries. Never include credentials in those fields.
- Approval is checkpointed first. One subsequent Git commit publishes `data/meal-plans/YYYY-MM-DD.json`, the latest cart, matching history, preferences, pantry sidecar, view and completion record. Existing input files are protected. Generated records bypass manual selection on pushes and cannot be submitted through the manual CLI. Keep using separate Markdown or text files for manual plans.
- Inspect the remote view, completion record, spend ledger and Actions run after failure. A competing push stops the stale writer. Refresh from the default branch and retry an unacknowledged event with its original ID. GitHub may replace queued runs, so Muse must reconcile each event. For recorded approval without completion, use **recover** before cutoff. It rechecks the plan and current preferences and skips completed work. Never republish by copying a generated file into the manual workflow.
- After a failed paid draft, changed config or infeasible veto, use **regenerate** to generate the resolved upcoming week before cutoff. Check **dry-run** for the target first. Regeneration costs count toward the same cap. A successful replacement invalidates earlier decisions. A failed attempt leaves the previous draft intact. Investigate stranded reservations against provider usage before any manual reconciliation. Never clear spend to retry.
- To disable, unset `PLANNER_ENABLED` and check for running jobs. Keep spend and completion records. Back up the default branch before upgrades. Unsupported schema versions fail validation. Migrate a copy with explicit version mapping, rerun offline checks and require a new review for changed plans. Roll back code and matching state together, preserving later charges and published cart IDs. A Git revert cannot cancel any external store action.

### Offline checks

```sh
npm run typecheck
npm run build
node --test tests/*.test.mjs
node --import tsx --test tests/planner/*/*.test.mjs
```

The TypeScript build uses the repository's no-emit configuration. [Lifecycle tests](tests/planner/integration/lifecycle.test.mjs) use a synthetic household, fake clock, mocked model and simulated Muse events. [Publication tests](tests/planner/integration/repository.test.mjs) use disposable local Git repositories. These checks exercise the local boundary only.
