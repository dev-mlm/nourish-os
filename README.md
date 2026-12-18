# Grocery Brain: Automated Meal-to-Cart Pipeline

An automated, Git-backed grocery normalization and routing engine. **Grocery Brain** turns raw meal plan files into structured, preference-aware shopping payloads for **Muse** (the edge price-optimization and cart-execution device).

The system uses a **Two-Stage Hybrid Architecture**:
1. **AI Semantic Extraction (OpenAI Structured Outputs):** Categorizes ingredients, deduplicates items across recipes, normalizes retail units, and links synonyms against a compact canonical glossary.
2. **Deterministic Preference Merging (TypeScript):** Enforces saved brand mandates, dietary tags, blacklisted substitutes, and store/vendor routing rules from `data/preferences.json` without LLM hallucination risk.

---

## System Architecture

```text
[Push Meal Plan to data/meal-plans/]
                 │
                 ▼
┌──────────────────────────────────────────────────────────┐
│ GitHub Actions: Brain Pipeline (brain-pipeline.yml)      │
│  1. Load compact glossary (id + name + aliases)          │
│  2. OpenAI Structured Output -> Normalize, Dedupe, Link  │
│  3. TypeScript Merger -> Apply preferences.json rules    │
│  4. Split Output -> normalItems[] vs specialtyItems[]    │
│  5. Atomic Git Pull --rebase & Commit latest_cart.json   │
└────────────────┬─────────────────────────────────────────┘
                 │ (HMAC Webhook Push or Git Poll)
                 ▼
┌──────────────────────────────────────────────────────────┐
│ Edge Device: Muse                                        │
│  1. Query Walmart & Instacart catalogs                   │
│  2. Score All-Walmart vs. All-Instacart vs. Split Cart   │
│  3. Present lowest total landed cost UI & substitutions  │
└────────────────┬─────────────────────────────────────────┘
                 │ (repository_dispatch via Fine-Grained PAT)
                 ▼
[GitHub Actions: Sync Preferences (sync-preferences.yml)]
```

---

## Repository Structure

```text
grocery-system/
├── .github/
│   └── workflows/
│       ├── brain-pipeline.yml        # Triggered on new/updated meal plan files
│       └── sync-preferences.yml      # Triggered by Muse via repository_dispatch
├── data/
│   ├── meal-plans/                   # Drop Markdown/JSON/text meal plans here
│   │   └── .gitkeep
│   ├── preferences.json              # Git-backed Brain Database (StoredPreference[])
│   └── output/
│       ├── latest_cart.json          # Active payload consumed by Muse
│       └── history/                  # Timestamped archive of generated carts
├── src/
│   ├── schema.ts                     # Enums, TypeScript interfaces, and Zod schemas
│   ├── run-brain.ts                  # Hybrid AI + Deterministic processor
│   └── sync-preferences.ts           # Upsert & alias-merging script for Muse feedback
├── package.json
├── tsconfig.json
└── README.md
```

---

## Local Installation & Configuration

### Prerequisites
* **Node.js:** `v22.x` or later
* **npm:** `v10.x` or later
* An **OpenAI API Key** with access to `gpt-4o-2024-08-06` (or newer Structured Outputs models)

### 1. Initialize & Install Packages

Clone the repository and install the runtime and development dependencies:

```bash
git clone https://github.com/<YOUR_USERNAME>/grocery-system.git
cd grocery-system

# Install runtime dependencies
npm install openai zod

# Install TypeScript & execution devDependencies
npm install -D typescript tsx @types/node
```

### 2. Configure `package.json`

Ensure your `package.json` uses ES Modules (`"type": "module"`) and defines the workflow scripts:

```json
{
  "name": "grocery-brain",
  "version": "2.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "brain": "tsx src/run-brain.ts",
    "sync-prefs": "tsx src/sync-preferences.ts",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "openai": "^4.77.0",
    "zod": "^3.24.1"
  },
  "devDependencies": {
    "@types/node": "^22.10.2",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2"
  }
}
```

### 3. Configure `tsconfig.json`

Create a `tsconfig.json` in the project root configured for Node 22 ESM resolution:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2023"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "noEmit": true
  },
  "include": ["src/**/*"]
}
```

### 4. Bootstrap Data Directories

Initialize the Git-backed preference database and input directory if they do not exist yet:

```bash
mkdir -p data/meal-plans data/output/history
touch data/meal-plans/.gitkeep
echo "[]" > data/preferences.json
```

Verify your setup compiles cleanly:

```bash
npm run typecheck
```

---

## Secrets & Key Management

### GitHub Repository Secrets
Navigate to **Settings → Secrets and variables → Actions** in your GitHub repository and configure:

| Secret Name | Required | Description |
| :--- | :--- | :--- |
| `OPENAI_API_KEY` | **Yes** | OpenAI Project API key (recommended: set a monthly spend cap in OpenAI billing). |
| `MUSE_WEBHOOK_URL` | Optional | Public HTTPS endpoint for Muse (e.g., via Tailscale Funnel or Cloudflare Tunnel) for instant push delivery. |
| `MUSE_WEBHOOK_SECRET` | Optional | 32-byte hex secret (`openssl rand -hex 32`) used to sign `X-Brain-Signature-256` HMAC headers. |

> **Note on `GITHUB_TOKEN`:** You do **not** need to create a secret for `GITHUB_TOKEN`. GitHub Actions automatically injects an ephemeral token scoped to `contents: write` for committing `latest_cart.json` and `preferences.json` without triggering recursive workflow loops.

### Muse Edge Device Credentials
On your local Muse device, generate a **GitHub Fine-Grained Personal Access Token (PAT)**:
1. Go to **GitHub Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. Set **Repository access** to **Only select repositories** → select `grocery-system`.
3. Under **Repository permissions**, grant:
   * **Contents:** `Read and write` (required for `repository_dispatch` and polling `latest_cart.json`)
   * **Metadata:** `Read-only`
4. Set a 90-day expiration and store the token in Muse's local `.env` or OS keychain as `MUSE_GITHUB_PAT`.

---

## Usage & Workflows

### 1. Generating a Cart from a Meal Plan
Add any Markdown, text, or JSON meal plan file into `data/meal-plans/` and push to `main`:

```bash
cat << 'EOF' > data/meal-plans/2026-12-20-week.md
# Dinner 1: Chickpea Spinach Curry
- 2 cans (15 oz) garbanzo beans
- 1 bag baby spinach
- 1 can coconut milk
- 3 cloves garlic

# Dinner 2: Garlic Lemon Pasta
- 1 lb spaghetti
- 4 cloves garlic
- 2 lemons
EOF

git add data/meal-plans/2026-12-20-week.md
git commit -m "plan: add week of 2026-12-20"
git push origin main
```

**What happens next:**
1. `.github/workflows/brain-pipeline.yml` detects the new meal plan file.
2. `src/run-brain.ts` merges the 7 cloves of garlic into `1 COUNT` Garlic Bulb, links `"garbanzo beans"` to `"Chickpeas"` if present in `preferences.json`, and applies saved brand/vendor rules.
3. Newly discovered items are seeded into `data/preferences.json` with safe defaults.
4. `data/output/latest_cart.json` (plus a snapshot in `data/output/history/`) is committed back to the repo and optionally POSTed to `MUSE_WEBHOOK_URL`.

You can also re-run any existing meal plan manually from the GitHub UI under **Actions → Brain - Process Meal Plan → Run workflow**.

### 2. Running Locally (Testing / Dry Run)
To test the Brain locally before pushing:

```bash
OPENAI_API_KEY="sk-..." \
MEAL_PLAN_FILES="data/meal-plans/2026-12-20-week.md" \
npm run brain
```

### 3. Updating Preferences from Muse
When you adjust a brand preference, lock an item to a vendor, or blacklist a substitute in the Muse UI, Muse sends a `repository_dispatch` event to update `data/preferences.json`:

```bash
curl -X POST https://api.github.com/repos/<YOUR_USERNAME>/grocery-system/dispatches \
  -H "Accept: application/vnd.github+json" \
  -H "Authorization: Bearer $MUSE_GITHUB_PAT" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  -d '{
    "event_type": "muse-preference-update",
    "client_payload": {
      "updates": [
        {
          "name": "Chickpeas",
          "aliases": ["Garbanzo Beans", "Ceci Beans"],
          "preferredBrands": ["Eden Organic"],
          "dietaryTags": ["organic", "no-salt-added"],
          "allowSubstitutions": false,
          "isSpecialty": true,
          "specialtyReasons": ["BRAND_MANDATE", "HIGHER_QUALITY"],
          "requiredVendor": "INSTACART",
          "preferredInstacartStore": "Sprouts"
        }
      ]
    }
  }'
```

*(To clear an existing `requiredVendor` or `preferredInstacartStore` lock, pass `null` for those fields in the update payload.)*

---

## Webhook Verification on Muse (Optional)

If you configure `MUSE_WEBHOOK_URL` and `MUSE_WEBHOOK_SECRET`, Muse should verify the `X-Brain-Signature-256` header against the raw request body before processing a cart:

```typescript
import crypto from "node:crypto";

export function verifyBrainSignature(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    secret: string
): boolean {
    if (!signatureHeader?.startsWith("sha256=")) return false;
    const expected =
        "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected));
}
```

---

## Concurrency & Git Safety

Both `brain-pipeline.yml` and `sync-preferences.yml` share the GitHub Actions concurrency group `grocery-git-state-lock` (`cancel-in-progress: false`) and execute `git pull --rebase origin main` prior to pushing. Simultaneous meal-plan commits and Muse preference updates are queued sequentially without merge conflicts or lost writes.