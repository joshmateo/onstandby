# AGENTS.md — OnStandby Repository Contract

## Single Source of Truth

The canonical upstream dataset for this repository (`joshmateo/onstandby`) is the **`Desk & Tech`** tab of the **`OnStandby`** Google Sheet:

- **Repository:** `joshmateo/onstandby`
- **Spreadsheet Title:** `OnStandby`
- **Spreadsheet ID:** `1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o`
- **Spreadsheet URL:** `https://docs.google.com/spreadsheets/d/1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o/edit`
- **Catalog Tab & Range:** `'Desk & Tech'!A1:I`
- **Downstream Artifact:** `data/onstandby.json`

Data flows strictly one-way from the Google Sheet into `data/onstandby.json` via `scripts/sync-from-sheet.mjs`, which in turn powers the static catalog UI (`index.html` + `styles.css`). Do **not** hand-edit `data/onstandby.json` without also updating the upstream Sheet and re-running the sync script.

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
  "synced_at": "2026-12-29T18:05:45Z",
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
3. `category` (`string`, required): Non-empty trimmed category label (currently `"Desk & Peripherals"`, `"Hi-Fi Audio"`, or `"Office & Home"`).
4. `status` (`string`, required): Enum strictly in `["open", "owned", "archived"]`.
5. `price_usd` (`number | null`, required): Non-negative finite USD number (rounded to at most 2 decimal places) or `null` when unknown/variable. Currency symbols (`$`) and thousands separators (`,`) are stripped during sync. **Never** store price ranges or text estimates in `price_usd`; leave range estimates (e.g., `"~$65–$110"`) in `notes` and set `price_usd` to `null`.
6. `specs` (`string`, required): Trimmed technical specification summary (`""` if blank).
7. `url` (`string | null`, required): Valid `http://` or `https://` product link, or `null` if unset.
8. `added_date` (`string`, required): Valid ISO-8601 calendar date (`YYYY-MM-DD`).
9. `notes` (`string`, required): Trimmed freeform notes, pricing ranges, or fulfillment annotations (`""` if blank).

---

## Sync, Build & Verification Commands

Requires **Node.js >= 20** (zero external `npm` dependencies).

```bash
# 1. Syntax-check the sync script
node --check scripts/sync-from-sheet.mjs

# 2. Sync directly from Google Sheets (requires authenticated `gsheets` CLI on PATH)
node scripts/sync-from-sheet.mjs

# 3. Sync from an exported CSV or Sheets API v4 JSON file
node scripts/sync-from-sheet.mjs --input /path/to/export.csv

# 4. Validate data/onstandby.json against all schema & key-order rules
node scripts/sync-from-sheet.mjs --verify

# 5. Preview the static catalog locally
python3 -m http.server 8000
```

---

## Static Frontend & Deployment Guidelines

- **Zero build step:** `index.html` and `styles.css` are served directly as static assets alongside `data/onstandby.json` using relative paths (`./styles.css`, `./data/onstandby.json`) so the site works identically at root `/` and under a GitHub Pages project path `/onstandby/`.
- **Visual direction:** Swiss-editorial, high-contrast typographic layout with sharp hairline rules, tabular numerals, accessible contrast, and zero card-chrome or neon clutter.
- **GitHub Pages:** `.github/workflows/pages.yml` validates `scripts/sync-from-sheet.mjs` and `data/onstandby.json`, stages `index.html`, `styles.css`, and `data/onstandby.json`, and deploys on pushes to `main`.
