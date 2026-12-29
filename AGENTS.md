# AGENTS.md — OnStandby Repository Contract

## Single Source of Truth

The canonical upstream dataset for this repository (`joshmateo/onstandby`) is the **`Desk & Tech`** tab of the **`OnStandby`** Google Sheet:

- **Repository:** `joshmateo/onstandby`
- **Spreadsheet Title:** `OnStandby`
- **Spreadsheet ID:** `1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o`
- **Spreadsheet URL:** `https://docs.google.com/spreadsheets/d/1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o/edit`
- **Catalog Tab & Range:** `'Desk & Tech'!A1:I`
- **Downstream Artifact:** `data/onstandby.json`

Data flows strictly one-way from the Google Sheet into `data/onstandby.json` via `scripts/sync-from-sheet.mjs`, which enriches each record with verified isolated studio product imagery (`image_url`), manufacturer attribution (`brand`), and source domain (`source_domain`) fetched directly from the row's official `url`, powering the static catalog UI (`index.html` + `styles.css`). Do **not** hand-edit `data/onstandby.json` without also updating the upstream Sheet and re-running the sync script.

### Sheet Protection Rules (Mandatory)

- **NEVER modify or overwrite `K1:L10` in `'Desk & Tech'`.** Cells `K1:L10` house live Summary Scorecard formulas (`COUNTA`, `COUNTIF`, `SUMIF`, `SUM`) evaluating `A2:E18` (and future catalog rows).
- When reading or exporting from the Sheet, scope reads to catalog columns `A:I` (or ignore columns beyond index `8` when parsing full-tab CSV exports).
- Any edits to the Sheet requested by the user must target narrow catalog cell ranges in columns `A:I` only—never rewrite an entire tab or clear across columns `J:L`.

---

## Schema Contract (`data/onstandby.json`)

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

## Attribution & Studio Plate Normalization Guidelines

- **Brand & Source Provenance:** Every item displayed in the UI must credit its `brand` and link directly to its `url` (`source_domain`), following an editorial directory model (similar to Curated Supply: `Brand · Category` header + *"Figures & imagery © `<brand>` · Source: `<source_domain>`"* provenance link) alongside the editorial rights and non-affiliation disclosure in the page colophon.
- **Normalized `RGBA` WebP Studio Plates (`assets/items/`):** To ensure uniform optical scale and eliminate mismatched studio backdrops, `scripts/build-plates.py` strips opaque backgrounds (`alpha = 0`), trims to the core hardware silhouette (`alpha >= 52`), applies optical-mass balancing onto a `960×768` (`5:4`) transparent WebP canvas (`./assets/items/ss-###.webp`), and records upstream provenance in `assets/items/manifest.json`.

---

## Sync, Build & Verification Commands

Requires **Node.js >= 20** (zero external `npm` dependencies) for Sheet sync/validation, and **Python >= 3.11** (`Pillow`, `rembg[cpu]`, `numpy`, `scipy`) when regenerating `.webp` cutout plates.

```bash
# 1. Syntax-check the sync script
node --check scripts/sync-from-sheet.mjs

# 2. Sync directly from Google Sheets (preserves existing ./assets/items/ss-###.webp plates, fetches new URLs)
node scripts/sync-from-sheet.mjs

# 3. Generate / refresh isolated 960x768 RGBA WebP studio plates and update data/onstandby.json
python3 scripts/build-plates.py --update-json

# 4. Sync from an exported CSV or Sheets API v4 JSON file
node scripts/sync-from-sheet.mjs --input /path/to/export.csv

# 5. Validate data/onstandby.json against all schema, key-order, and local-plate existence rules
node scripts/sync-from-sheet.mjs --verify

# 6. Preview the static catalog locally
python3 -m http.server 8000
```

---

## Static Frontend & Deployment Guidelines

- **Production URL:** `https://onstandby.design` (custom domain served from root `/` via GitHub Pages).
- **Zero frontend build step:** `index.html`, `styles.css`, `assets/items/*.webp`, and `data/onstandby.json` are served directly as static assets using relative paths (`./styles.css`, `./data/onstandby.json`, `./assets/items/ss-###.webp`) so the site works cleanly at the custom root domain (`https://onstandby.design/`) and in local static previews.
- **Visual direction:** Image-forward Swiss-editorial, high-contrast typographic layout with transparent `RGBA` product cutouts rendered at balanced optical scale over a shared warm-neutral studio plinth (`--plate-bg`), sharp hairline rules, tabular numerals, accessible contrast, and zero card-chrome or neon clutter.
- **GitHub Pages:** `.github/workflows/pages.yml` validates `scripts/sync-from-sheet.mjs` and `data/onstandby.json` (including on-disk verification of every `./assets/items/ss-###.webp` plate), stages `index.html`, `styles.css`, `assets/items/`, and `data/onstandby.json`, and deploys on pushes to `main` to `https://onstandby.design`.
