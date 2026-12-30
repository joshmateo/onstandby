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
9. `image_url` (`string | null`, required): Verified remote `https://` official manufacturer or authorized dealer image URL (hotlinked directly — **never** a local/relative self-hosted path), or `null` if unavailable.
10. `is_packshot` (`boolean`, optional — defaults to `true` when omitted): Present immediately after `image_url` when set explicitly. `true` (or omitted) renders studio packshots with `object-fit: contain` and uniform internal padding; `false` renders edge-to-edge full-bleed with `object-fit: cover` and no padding.
11. `image_backdrop` (`"white" | "cool-white" | "light-grey" | "mid-grey"`, optional): Present after `image_url` / `is_packshot` for studio photographs needing explicit backdrop harmonization. `"white"` applies `mix-blend-mode: multiply` with `filter: none` to full-bleed white-sweep shots (`is_packshot: false`). `"cool-white"`, `"light-grey"`, and `"mid-grey"` apply `mix-blend-mode: normal` with a calibrated brightness/warmth filter matched to `--plate-bg` (`#f4f4f2`) for uniform off-white or grey sweeps (e.g., `#f5f5f7`, `#efefef`, `#e0e0e0`), avoiding the iOS/iPadOS 26 WebKit bug where combining `filter` + `mix-blend-mode: multiply` drops blending and renders opaque white boxes.
12. `source_domain` (`string | null`, required): Lowercase hostname of `url` (without `www.`) for transparent per-item source credit, or `null` if `url` is unset.
13. `added_date` (`string`, required): Valid ISO-8601 calendar date (`YYYY-MM-DD`).
14. `notes` (`string`, required): Trimmed freeform notes, pricing ranges, or fulfillment annotations (`""` if blank).

---

## Attribution & No Self-Hosted Third-Party Imagery Policy

- **No Self-Hosted Third-Party Images:** Never download, commit, or re-host manufacturer or dealer product photographs in this repository (do **not** create `assets/items/` or store third-party media files in git). This repository contains only source code and factual catalog metadata under the MIT license.
- **Direct Hotlinking & WebKit-Safe CSS Harmonization:** Render remote `image_url` assets directly with `referrerpolicy="no-referrer"`, `loading="lazy"`, and `decoding="async"` inside fixed-aspect tinted containers (`--plate-bg: #f4f4f2`). Pure white or transparent packshots (`is_packshot !== false`, no `image_backdrop`) use `object-fit: contain`, uniform padding, and `mix-blend-mode: multiply` with **no `filter`** (never combine `filter` and `mix-blend-mode` on the same element due to the iOS/iPadOS 26 WebKit compositor bug). Studio-sweep photos with `image_backdrop` (`cool-white`, `light-grey`, `mid-grey`) use `mix-blend-mode: normal` with a calibrated tone filter matched to `--plate-bg`.
- **Resilient Typographic Fallback:** Every `<img>` must attach an `onerror` fallback handler that swaps a failed image (e.g., 403/404) with a minimal typographic fallback card displaying the item's brand, title, and category/specs so the grid never breaks.
- **Brand & Source Provenance:** Every item displayed in the UI must credit its `brand` and link directly to its `url` (`source_domain`), alongside the editorial rights and non-affiliation disclosure in the page colophon.

---

## Sync, Build & Verification Commands

Requires **Node.js >= 20** (zero external `npm` dependencies).

```bash
# 1. Syntax-check scripts
node --check scripts/sync-from-sheet.mjs
node --check scripts/check-images.mjs

# 2. Sync directly from Google Sheets (reuses cached remote image_url & is_packshot for unchanged URLs, fetches new ones)
node scripts/sync-from-sheet.mjs

# 3. Force re-fetching remote product image URLs across all items
node scripts/sync-from-sheet.mjs --refresh-images

# 4. Sync from an exported CSV or Sheets API v4 JSON file
node scripts/sync-from-sheet.mjs --input /path/to/export.csv

# 5. Validate data/onstandby.json against all schema, key-order, and remote-URL rules
node scripts/sync-from-sheet.mjs --verify

# 6. Check that every remote image_url in data/onstandby.json resolves with HTTP 2xx
node scripts/check-images.mjs

# 7. Preview the static catalog locally
python3 -m http.server 8000
```

---

## Static Frontend & Deployment Guidelines

- **Production URL:** `https://onstandby.design` (custom domain served from root `/` via GitHub Pages).
- **Zero frontend build step:** `index.html`, `styles.css`, and `data/onstandby.json` are served directly as static assets using relative paths (`./styles.css`, `./data/onstandby.json`) so the site works cleanly at the custom root domain (`https://onstandby.design/`) and in local static previews.
- **Visual direction:** Image-forward Swiss-editorial, high-contrast typographic layout with remote manufacturer photography unified on a softly tinted studio surface (`--plate-bg`), sharp hairline rules, tabular numerals, accessible contrast, and zero card-chrome or neon clutter.
- **GitHub Pages:** `.github/workflows/pages.yml` validates `scripts/sync-from-sheet.mjs`, `scripts/check-images.mjs`, and `data/onstandby.json`, stages `index.html`, `styles.css`, and `data/onstandby.json`, and deploys on pushes to `main` to `https://onstandby.design`.
- **Automated Broken-Image Monitoring:** `.github/workflows/check-images.yml` runs `node scripts/check-images.mjs` weekly (and on `workflow_dispatch`), failing the workflow if any hotlinked `image_url` returns a non-2xx response so it can be swapped in the Google Sheet.
