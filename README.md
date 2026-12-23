# Grocery Brain for nourish-os

## ✅ To Do

> **Status:** Core pipeline proven end to end (Dec 23, 2026 dry run: meal plan → GitHub Actions → cart JSON in Git → Walmart cart built by Muse). What remains is turning the dry run into a weekly routine.

### 🔜 Next up

- [ ] **Connect meal-plan creation** — decide how plans get written (e.g. via ChatGPT) and land in `data/meal-plans/` in a format the pipeline handles well; settle on a template so ingredients and quantities parse cleanly.
- [ ] **Pick the weekly run day and time** — one fixed slot when the system runs and Muse checks Git for the new cart, timed so the store cart is ready to review before shopping day.
- [ ] **Decide the branch strategy** — does every run need a fresh branch, or do meal plans and carts live on `main`? (The workflow triggers on any branch; the dry run used a throwaway branch so `main` stayed clean.)

### 🛒 Store & checkout

- [ ] **Choose the default store** — Walmart, Instacart, or split by item type; confirm delivery vs. pickup and the delivery address/window Muse should price against.
- [ ] **Route specialty items** — decide where `specialtyItems` go (e.g. a named Instacart store) since the dry run had none and that path is untested.
- [ ] **Set the approval flow** — Muse builds the cart automatically but never checks out without explicit approval; decide how long a built cart stays valid before prices/stock need a refresh.

### 🧠 Preferences & data

- [ ] **Seed `data/preferences.json`** — it is still `[]`; add the brands, dietary rules, substitution policy, and vendor locks that make carts match how we actually shop.
- [ ] **Decide how preference updates flow** — `sync-preferences.yml` only triggers on `repository_dispatch`, which Muse cannot send; either keep a separate credential for dispatches or have Muse write `data/preferences.json` directly with approval.
- [ ] **Plan data retention** — how long meal plans and `data/output/history/` snapshots accumulate before pruning.

### 🔧 Housekeeping

- [ ] **Clean up test branches** — delete `dry-run-2026-12-23`, `muse-access-test-2026-12-23`, `fix/workflow-structure`, and `remove-webhook-delivery` once nothing references them.
- [ ] **Remove unused secrets** — delete `MUSE_WEBHOOK_URL` / `MUSE_WEBHOOK_SECRET` from repo secrets if they were ever created; nothing reads them anymore.
- [ ] **Failure alerting** — decide how a failed Actions run (bad plan, OpenAI error, push race) surfaces instead of silently producing no cart.
- [ ] **Watch OpenAI cost** — the processor calls `gpt-4o` per run and retries can reprocess; confirm the per-run cost is acceptable at weekly cadence.

---

Grocery Brain turns meal plans into shopping carts for Muse. OpenAI extracts ingredients, combines quantities and matches aliases. TypeScript applies saved brand, dietary and vendor preferences and separates regular items from specialty items. Muse reads the resulting cart from Git on a schedule and builds the store cart from it.

## Repository structure

```text
nourish-os/
├── .github/workflows/
│   ├── brain-pipeline.yml
│   └── sync-preferences.yml
├── data/
│   ├── meal-plans/
│   ├── preferences.json
│   └── output/
│       ├── latest_cart.json
│       └── history/              # Created on first generation
├── scripts/                      # Workflow helpers
├── src/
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

Enable Actions and put both workflow files on the default branch so manual runs and Muse dispatches are available. Ensure the selected branch also contains the workflow and its helpers. Both workflows request `contents: write` through GitHub's automatic `GITHUB_TOKEN`. Check repository permissions and branch rules before relying on direct bot pushes.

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

Both workflows can update preferences. Each attempt starts from the latest remote branch in a clean runner checkout, regenerates the cart or reapplies the original updates, commits as a bot and pushes normally. If a push fails and the branch has advanced, the job waits briefly and retries, up to three attempts total. No force pushes are used. Reprocessing can incur additional model charges. Event ordering and exactly-once processing are not guaranteed.

For a failed write, inspect the failed Actions step and the target branch's recent commits. Verify whether the intended change landed, then check branch rules, token permissions, input validity and competing updates. Once the cause is resolved, use **Re-run failed jobs** for a still-current event or submit a corrected dispatch or manual plan. Avoid replaying an old patch over newer preferences.
