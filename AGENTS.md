# AGENTS.md — OnStandby Repository & Design System Contract

## 1. Single Source of Truth (Catalog Data)

The canonical upstream dataset for this repository (`joshmateo/onstandby`) is the **`Desk & Tech`** tab of the **`OnStandby`** Google Sheet:

- **Repository:** `joshmateo/onstandby`
- **Spreadsheet Title:** `OnStandby`
- **Spreadsheet ID:** `1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o`
- **Spreadsheet URL:** `https://docs.google.com/spreadsheets/d/1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o/edit`
- **Catalog Tab & Range:** `'Desk & Tech'!A1:I`
- **Downstream Artifact:** `data/onstandby.json`

Data flows strictly one-way from the Google Sheet into `data/onstandby.json` via `scripts/sync-from-sheet.mjs`, which enriches each record with verified isolated studio product imagery (`image_url`), manufacturer attribution (`brand`), and source domain (`source_domain`) fetched directly from the row's official `url`. Do **not** hand-edit `data/onstandby.json` without also updating the upstream Sheet and re-running the sync script.

### Sheet Protection Rules (Mandatory)

- **NEVER modify or overwrite `K1:L10` in `'Desk & Tech'`.** Cells `K1:L10` house live Summary Scorecard formulas (`COUNTA`, `COUNTIF`, `SUMIF`, `SUM`) evaluating `A2:E18` (and future catalog rows).
- When reading or exporting from the Sheet, scope reads to catalog columns `A:I` (or ignore columns beyond index `8` when parsing full-tab CSV exports).
- Any edits to the Sheet requested by the user must target narrow catalog cell ranges in columns `A:I` only—never rewrite an entire tab or clear across columns `J:L`.

---

## 2. Design System & Compiler Architecture (`src/` → `dist/`)

Modeled after `joshmateo/portfolio`, OnStandby uses a zero-dependency Node.js design-system compiler at its core (`build.mjs` + `compiler/`):

- **Source-Only Repo (`dist/` Build Output):** Edit `src/`, `compiler/`, `build.mjs`, `data/`, and `assets/` — never hand-edit or commit `dist/`.
- **Design Tokens (`src/tokens.json`):** Single source of truth for primitive colors, system sans/mono typography, layout geometry, type scale, spacing, motion curves, `themes.paper` (archival warm paper) and `themes.ink` (dark carbon ledger), plus the `contrast` WCAG 2.2 AA verification matrix.
- **Layered Token-Pure CSS (`src/styles/{base,layout,components,utilities}.css`):** Compiled into `@layer tokens, base, layout, components, utilities` (`dist/styles/main.css?v=<hash>`). `compiler/tokens.mjs` enforces zero literal hex/`rgb()`/named colors, zero undefined `var(--*)` properties, and WCAG 2.2 AA contrast across both `Paper` and `Ink` themes.
- **Build-Time `<ui-*>` Components (`compiler/components/{parser,shell,catalog}.mjs`):** `src/pages/index.html` composes `<ui-layout>`, `<ui-hero>`, `<ui-scorecard>`, and `<ui-controls>`—rendering the fixed 12-column responsive masthead (`<nav aria-label="Primary">` with progressive `popover="auto"` collapse), mechanical `Ink` (`●`) / `Paper` (`○`) theme switch, native `<dialog id="search-dialog" closedby="any">` command-palette search (`⌘K` / `/`) synced with inline filtering & URL query params, and the structured multi-column colophon footer (`#colophon`).
- **Design System Catalog Skill (`.agents/skills/onstandby-design-system/`):** Auto-generated inventory in `.agents/skills/onstandby-design-system/references/catalog.md`. Run `npm run catalog:sync` whenever tokens, styles, or `<ui-*>` components change (`npm test` enforces zero drift).
- **See also:** [`.agents/rules/design-system.md`](./.agents/rules/design-system.md) for detailed UI, motion, and accessibility guardrails.

---

## 3. Schema Contract (`data/onstandby.json`)

### Top-Level Envelope

Keys must appear in this exact deterministic order:

```json
{
  "source": "https://docs.google.com/spreadsheets/d/1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o/edit",
  "sheet": "OnStandby",
  "synced_at": "2026-12-29T18:10:00Z",
  "items": []
}
```

| Field | Type | Rule |
| :--- | :--- | :--- |
| `source` | `string` | Non-empty canonical Google Sheet URL. |
| `sheet` | `string` | Source sheet name (`"OnStandby"`). |
| `synced_at` | `string` | UTC ISO-8601 timestamp (`YYYY-MM-DDTHH:mm:ssZ`). Preserved across runs if normalized `items` are unchanged. |
| `items` | `Array<Item>` | Deduplicated by `id` and sorted ascending by numeric `id` suffix (`ss-001`, `ss-002`, …). |

### Item Schema

Every item object must preserve this exact key order:

1. `id` (`string`, required): Matches `/^ss-\d{3,}$/` (pattern `ss-###`, lowercase, unique). Duplicate IDs in upstream exports resolve deterministically (latest row wins with a stderr warning).
2. `title` (`string`, required): Non-empty trimmed product or hardware title.
3. `brand` (`string`, required): Non-empty manufacturer or studio name resolved during sync for explicit attribution.
4. `category` (`string`, required): Non-empty trimmed category label (currently `"Desk & Peripherals"`, `"Hi-Fi Audio"`, or `"Office & Home"`).
5. `status` (`string`, required): Enum strictly in `["open", "owned", "archived"]` (displayed in UI as *On Standby*, *In Rotation*, and *Archived*).
6. `price_usd` (`number | null`, required): Non-negative finite USD number (rounded to at most 2 decimal places) or `null` when unknown/variable. Currency symbols (`$`) and thousands separators (`,`) are stripped during sync. **Never** store price ranges or text estimates in `price_usd`; leave range estimates (e.g., `"~$65–$110"`) in `notes` and set `price_usd` to `null`.
7. `specs` (`string`, required): Trimmed technical specification summary (`""` if blank).
8. `url` (`string | null`, required): Valid `http://` or `https://` official manufacturer or authorized dealer link, or `null` if unset.
9. `image_url` (`string | null`, required): Relative path to a verified normalized `960×768` (`5:4`) `RGBA` WebP studio plate (`./assets/items/ss-###.webp`, background-stripped and optically balanced by `scripts/build-plates.py`), or a verified `https://` isolated studio packshot fallback URL extracted from `url` for newly synced rows, or `null` if unavailable.
10. `source_domain` (`string | null`, required): Lowercase hostname of `url` (without `www.`) for transparent per-item source credit, or `null` if `url` is unset.
11. `added_date` (`string`, required): Valid ISO-8601 calendar date (`YYYY-MM-DD`).
12. `notes` (`string`, required): Trimmed freeform notes, pricing ranges, or fulfillment annotations (`""` if blank).

---

## 4. Attribution & Studio Plate Normalization Guidelines

- **Brand & Source Provenance:** Every item displayed in the UI must credit its `brand` and link directly to its `url` (`source_domain`), following an editorial directory model (`Brand · Category` header + *"Figures & imagery © `<brand>` · Source: `<source_domain>`"* provenance link) alongside the editorial rights and non-affiliation disclosure in the page colophon.
- **Normalized `RGBA` WebP Studio Plates (`assets/items/`):** To ensure uniform optical scale and eliminate mismatched studio backdrops, `scripts/build-plates.py` strips opaque backgrounds (`alpha = 0`), trims to the core hardware silhouette (`alpha >= 52`), applies optical-mass balancing onto a `960×768` (`5:4`) transparent WebP canvas (`./assets/items/ss-###.webp`), and records upstream provenance in `assets/items/manifest.json`.

---

## 5. Sync, Build & Verification Commands

Requires **Node.js >= 20** (zero external `npm` dependencies) for design-system compilation, tests, and Sheet sync/validation, and **Python >= 3.11** (`Pillow`, `rembg[cpu]`, `numpy`, `scipy`) when regenerating `.webp` cutout plates.

```bash
# 1. Compile tokens, @layer CSS, <ui-*> templates, data, and plates into dist/ (runs all 6 gates)
node build.mjs

# 2. Sync & check the design-system catalog skill (zero-drift gate)
node .agents/skills/onstandby-design-system/scripts/sync-catalog.mjs
node .agents/skills/onstandby-design-system/scripts/sync-catalog.mjs --check

# 3. Run design-system compiler & gate unit tests
node --test tests/compiler.test.mjs

# 4. Start local dev server + watcher on dist/ (default http://127.0.0.1:8000)
node dev.mjs

# 5. Sync catalog data directly from Google Sheets & validate schema
node scripts/sync-from-sheet.mjs
node scripts/sync-from-sheet.mjs --verify

# 6. Generate / refresh isolated 960x768 RGBA WebP studio plates
python3 scripts/build-plates.py --update-json
```

---

## 6. Deployment Guidelines

- **Production URL:** `https://onstandby.design` (custom domain served from root `/` via GitHub Pages).
- **GitHub Pages (`.github/workflows/pages.yml`):** Validates `scripts/sync-from-sheet.mjs --verify`, compiles `dist/` via `node build.mjs`, verifies zero design-system catalog drift (`sync-catalog.mjs --check`), runs `node --test tests/compiler.test.mjs`, and deploys `dist/` on pushes to `main`.
- **Branch Discipline:** Keep feature and design-system work on a feature branch (e.g. `feat/*`, `fix/*`) and do not push directly to `main` unless explicitly deploying.
