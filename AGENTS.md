# AGENTS.md: OnStandby Repository & Design System Contract

## 1. Single Source of Truth (Catalog Data)

The canonical upstream dataset for this repository (`joshmateo/onstandby`) is the **`Desk & Tech`** tab of the **`OnStandby`** Google Sheet:

- **Repository:** `joshmateo/onstandby`
- **Spreadsheet Title:** `OnStandby`
- **Spreadsheet ID:** `1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o`
- **Spreadsheet URL:** `https://docs.google.com/spreadsheets/d/1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o/edit`
- **Catalog Tab & Range:** `'Desk & Tech'!A1:J` (canonical catalog columns `A:I` plus optional Column `J` `image_url` with `#os-*` art-direction fragments)
- **Downstream Artifact:** `data/onstandby.json`

Data flows strictly one-way from the Google Sheet into `data/onstandby.json` via `scripts/sync-from-sheet.mjs`, which enriches each record with a verified remote manufacturer/dealer product image URL (`image_url`), blend hint (`is_packshot`), optional backdrop hint (`image_backdrop`), optional non-destructive framing (`image_frame`, parsed from JSON or `#os-*` fragments on Column `J` `image_url`), manufacturer attribution (`brand`), and source domain (`source_domain`) fetched directly from the row's official `url`. Do **not** hand-edit `data/onstandby.json` without also updating the upstream Sheet (or setting `image_locked: true` for curated imagery) and re-running the sync script.

### Sheet Protection Rules (Mandatory)

- **NEVER modify or overwrite `K1:L10` in `'Desk & Tech'`.** Cells `K1:L10` house live Summary Scorecard formulas (`COUNTA`, `COUNTIF`, `SUMIF`, `SUM`) evaluating `A2:E18` (and future catalog rows).
- When reading or exporting from the Sheet, scope reads to catalog columns `A:J` (and strictly ignore scorecard columns `K:L`, indices `10..11`, when parsing full-tab CSV exports).
- Any edits to the Sheet requested by the user must target narrow catalog cell ranges in columns `A:J` only; never rewrite an entire tab or clear across columns `K:L`.

---

## 2. Design System, Pre-Rendering & Gallery Contract (`src/` -> `dist/`)

OnStandby is an **image-first, tactile Swiss object gallery** powered by a zero-dependency Node.js compiler (`build.mjs` + `compiler/`):

- **Source-Only Repo (`dist/` Build Output):** Edit `src/`, `compiler/`, `build.mjs`, `scripts/`, and `data/`. Never hand-edit or commit `dist/`.
- **Build-Time Normalization & Static Pre-Rendering (`compiler/catalog-model.mjs` + `build.mjs`):** `build.mjs` normalizes `data/onstandby.json` into a clean gallery view-model, embeds it in `<script id="onstandby-data" type="application/json">`, and pre-renders every static `<article class="object-card">` directly into `dist/index.html` so first paint is instant with zero `"Loading catalog"` flash. Client JS (`src/scripts/catalog.js`) hydrates filtering, URL state (`?category=`, `?status=`, `?accessories=`, `#os-XXX` with `#ss-XXX` redirect), `⌘K` / `/` search, and the slide-over inspection drawer.
- **Image-First Card Rule (Max 3 Text Elements on Card Face):**
  - Photography dominates (~75-80% of each card) inside a `4:3` `--plate-bg` (`#f4f4f2`) studio well.
  - Show a quiet top-left corner status badge (LED dot + `In Rotation`) *only* for `owned` (`In Rotation`) items; `On Standby` is the default state and carries no badge.
  - Below the well, render at most 3 text elements: (1) clean object name (stripped of parenthetical quantity notes and em-dash suffixes), (2) optional clean price (`$599`, `~$2,500`, `~$65-$110`, omitted cleanly when unknown; never `"Price TBD"`, `"Unquoted"`, or `"—"`), and (3) maker/brand + subtle outbound domain chip (`us.kef.com ↗`) revealed on hover/focus.
  - **Never** render raw `specs`, `notes`, or `ss-XXX`/`os-XXX` IDs on the grid card face; reserve full scannable spec pills, sanitized human notes, and bidirectional pairing links for the slide-over inspection `<dialog id="inspect-dialog" closedby="any">`.
- **Outbound Link Hygiene Rules:**
  - Strip tracking and Shopify variant query params (`?variant=`, `utm_*`, etc.) while leaving `image_url` untouched.
  - Rewrite checkout-funnel URLs (`/buy.html`, `/shop/buy-home/...`) to canonical product overview URLs where applicable.
  - Suppress outbound link rendering completely for undecided multi-brand comparisons (e.g., `"e.g., Brand A or Brand B"` or `"Brand A / Brand B / Brand C"`).
  - Label outbound links with the clean hostname without `www.` (`teenage.engineering ↗`, `o-ii.studio ↗`, `us.kef.com ↗`) rather than generic `"View Product"` or `"Source"` copy.
- **Zero-Em-Dash & Quiet Cost Breakdown Rules:**
  - **Zero em-dashes (`—`, U+2014)** anywhere in `<title>` (`OnStandby · Josh Mateo`), meta descriptions, headings, empty states, footer, or normalized catalog strings (enforced by `compiler/gates.mjs`).
  - **Filter-Reactive Swiss Cost Breakdown (No ERP Chrome):** Never render bulky 5-card ERP KPI dashboards, private Google Sheet links, pipeline strings, or multi-column legal disclaimer cards in the public UI. Render a single compact 3-cell hairline cost breakdown strip (`#cost-breakdown`) directly beneath the filter bar that dynamically updates totals and estimated ranges across `All` / `Standby` / `In Rotation`, active category, and cabling toggles. Keep the header minimal (wordmark left, `⌘K` search + theme toggle right) and the footer a single quiet hairline row.
- **System Accessories & Cross-Linking:** Hide commodity cabling/wiring rows behind the `"Show cabling & accessories"` toggle by default and automatically cross-link them inside their parent object's inspection drawer whenever `specs` or `notes` reference another catalog object.
- **Design Tokens & Layered Token-Pure CSS (`src/tokens.json`, `src/styles/*.css`):** Compiled into `@layer tokens, base, layout, components, utilities`. `compiler/tokens.mjs` enforces zero literal hex/`rgb()`/named colors, zero undefined `var(--*)` properties, and WCAG 2.2 AA contrast across both `Paper` and `Ink` themes.
- **Design System Catalog Skill (`.agents/skills/onstandby-design-system/`):** Auto-generated inventory in `.agents/skills/onstandby-design-system/references/catalog.md`. Run `npm run catalog:sync` whenever tokens, styles, or `<ui-*>` components change (`npm test` enforces zero drift).
- **See also:** [`.agents/rules/design-system.md`](./.agents/rules/design-system.md).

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
| `items` | `Array<Item>` | Deduplicated by `id` and sorted ascending by numeric `id` suffix (`os-001`, `os-002`, ...). |

### Item Schema

Every item object must preserve this exact key order:

1. `id` (`string`, required): Canonical `/^os-\d{3,}$/` (legacy `ss-###` still accepted during transitions and redirected at `#ss-###` -> `#os-###`).
2. `title` (`string`, required): Non-empty trimmed product or hardware title.
3. `brand` (`string`, required): Non-empty manufacturer or studio name resolved during sync for explicit attribution.
4. `category` (`string`, required): Non-empty trimmed category label (`"Desk & Peripherals"`, `"Hi-Fi Audio"`, or `"Office & Home"`).
5. `status` (`string`, required): Enum strictly in `["open", "owned", "archived"]` (displayed in UI as *Standby*, *In Rotation*, and *Archived*).
6. `price_usd` (`number | null`, required): Non-negative finite USD number (rounded to at most 2 decimal places) or `null` when unknown/variable. Currency symbols (`$`) and thousands separators (`,`) are stripped during sync. **Never** store price ranges or text estimates in `price_usd`; leave range estimates (e.g., `"~$65-$110"`) in `notes` and set `price_usd` to `null`.
7. `specs` (`string`, required): Trimmed technical specification summary (`""` if blank).
8. `url` (`string | null`, required): Valid `http://` or `https://` official manufacturer or authorized dealer link, or `null` if unset.
9. `image_url` (`string | null`, required): Valid remote `https://` official manufacturer or authorized dealer product image URL resolved from `url`, or `null` if unavailable. Never store relative/local self-hosted paths.
10. `is_packshot` (`boolean`, optional, defaults to `true` when omitted): Present immediately after `image_url` when set explicitly. `true` (or omitted) renders studio packshots with `object-fit: contain` and uniform internal padding; `false` (transparent cutouts) uses the identical padded `object-fit: contain` well with `mix-blend-mode: normal`. Full-bleed `object-fit: cover` is not allowed anywhere.
11. `image_backdrop` (`"white" | "cool-white" | "light-grey" | "mid-grey"`, optional): Present after `image_url` / `is_packshot` for studio photographs needing explicit backdrop harmonization. `"white"` applies `mix-blend-mode: multiply` with `filter: none` to full-bleed white-sweep shots (`is_packshot: false`). `"cool-white"`, `"light-grey"`, and `"mid-grey"` apply `mix-blend-mode: normal` with a calibrated brightness/warmth filter matched to `--plate-bg` (`#f4f4f2`) for uniform off-white or grey sweeps (e.g., `#f5f5f7`, `#efefef`, `#e0e0e0`), avoiding the iOS/iPadOS 26 WebKit bug where combining `filter` + `mix-blend-mode: multiply` drops blending and renders opaque white boxes.
11b. `image_frame` (`{ mode?: "packshot" | "alpha" | "cutout" | "mat", blend?: "multiply" | "normal", inset?: string, radius?: number, zoom?: number, tx?: number, ty?: number, contrast?: number, brightness?: number, feather_bottom?: number }`, optional): Placed after `image_url` / `is_packshot` / `image_backdrop` and before `image_focus`. Configures non-destructive CSS cutout, white-point knockout, or archival mat framing inside the universal `14%` safe-zone stage. Also parsed automatically from `#os-*` hash fragments appended to `image_url` (e.g., `#os-mode=cutout&inset=0,0,13.7,0&zoom=1.44&tx=-3&ty=-5.6&levels=1.06,1.06`).
12. `image_focus` (`{ x: number, y: number, position?: string, shift?: [number, number] }`, **required** whenever `image_url` is non-null; omitted when `image_url` is `null`): Calibrated foreground subject optical center `(x, y)` in percentages (`0`–`100`) plus computed `shift` (`[dx, dy]` within `±12%` on non-bleeding axes). Automatically measured and written by `scripts/sync-from-sheet.mjs` and `scripts/calibrate-focus.mjs`, and hard-enforced by `sync-from-sheet.mjs --verify`, `build.mjs`, `npm run focus:check`, and GitHub Actions CI.
12b. `image_locked` (`true`, optional): Placed immediately after `image_focus`. Marks a hand-curated `image_url` / `is_packshot` / `image_backdrop` / `image_frame` / `image_focus` set; `scripts/sync-from-sheet.mjs` keeps these verbatim unless Sheet Column `J` explicitly supplies a new `image_url`.
13. `source_domain` (`string | null`, required): Lowercase hostname of `url` (without `www.`) for transparent per-item source credit, or `null` if `url` is unset.
14. `added_date` (`string`, required): Valid ISO-8601 calendar date (`YYYY-MM-DD`).
15. `notes` (`string`, required): Trimmed freeform notes, pricing ranges, or fulfillment annotations (`""` if blank).

---

## 4. Attribution, Optical Centering & No Self-Hosted Third-Party Imagery Policy

- **No Self-Hosted Third-Party Images:** Never download, commit, or re-host manufacturer or dealer product photographs in this repository (do **not** create `assets/items/` or store third-party media files in git). This repository contains only source code and factual catalog metadata under the MIT license.
- **Direct Hotlinking & WebKit-Safe CSS Harmonization:** Render remote `image_url` assets directly with `referrerpolicy="no-referrer"` and `decoding="async"` inside fixed-aspect `4:3` tinted studio wells (`--plate-bg: #f4f4f2`) with a universal outer safe-zone inset (`--well-pad: 14%` on cards, `12%` on the inspection drawer, `10%` on thumbs) enforced on `.object-media-stage`. Never combine `filter` and `mix-blend-mode: multiply` on the same DOM element (iOS/iPadOS 26 WebKit drops blending); when white-point knockout `contrast`/`brightness` levels are paired with `multiply`, `.object-media-stage--blend-multiply` carries `mix-blend-mode: multiply` while the child `<img>` carries `filter`.
- **Mandatory Optical Focal-Point Centering (`image_focus`):** Every remote product image MUST have calibrated `image_focus` metadata verified via `node scripts/calibrate-focus.mjs --check`. When `image_frame` supplies explicit framing overrides (`cutout`, `mat`, `inset`, `zoom`, `tx`, `ty`), CSS uses `--os-*` custom properties inside `.object-media-stage`.
- **Architectural Typographic Fallback:** Every `<img>` must attach an `onerror` fallback handler (and check pre-rendered `img.complete && img.naturalWidth === 0` on hydration) that swaps a failed or missing image cleanly to the architectural fallback plate (subtle 1px hairline grid + oversized monogram + maker/category tag) so the gallery never breaks.
- **Brand & Source Provenance:** Every object credits its maker (`brand`), displays its canonical domain link (`us.kef.com ↗`) when a single canonical product is chosen, and sits above the quiet colophon disclosure.

### Image Resolver, Non-Destructive `image_frame` Modes & Quality Gates

- **Never default to `og:image`** when a gallery exists: prefer Shopify `/products/<handle>.json` `images[]`, JSON-LD `Product.image`, or high-res `<picture>`/`srcset` assets. Apple store assets (`store.storeimages.cdn-apple.com/.../is/<name>?wid=1600&hei=1600&fmt=png-alpha`) are preferred for Apple products.
- **Reject multi-unit and composite frames:** aspect ratio wider than `1.75:1` (unless sliced to a single unit via `image_frame` `cutout`), longest side under `800px`, or URL/alt tokens `views`, `lineup`, `all-colors`, `family`, `comparison`, `exploded`, `diagram`, `bundle`.
- **Universal `14%` safe-zone media stage (`.object-media-stage`):** No image may ever bleed to the outer card border. Inside `.object-media-stage`, four modes are supported:
  - `mode: "packshot"` (default): `object-fit: contain; mix-blend-mode: multiply;` + optional white-point knockout `contrast`/`brightness`.
  - `mode: "alpha"`: `object-fit: contain; mix-blend-mode: normal;` for transparent PNG/WebP cutouts of dark anodized hardware.
  - `mode: "cutout"`: `clip-path: inset(var(--os-inset) round var(--os-radius))` (+ optional `feather_bottom` linear-gradient mask) and `transform: scale(var(--os-zoom)) translate(var(--os-tx), var(--os-ty))` to slice off floating desk props or multi-view halves non-destructively.
  - `mode: "mat"`: frames unclippable dark or edge-bleeding studio shots inside a neat `1px`-bordered, `4px`-radius `4:3` archival mat strictly inside the `14%` outer safe-zone padding.
- `scripts/check-images.mjs` enforces these rules on the effective post-cutout, post-levels perimeter, failing any unframed dark/lifestyle/bleeding image. Curated configurations carry `image_locked: true`.

---

## 5. Sync, Build & Verification Commands

Requires **Node.js >= 20** (zero external `npm` dependencies; Python 3 + Pillow for pixel-level optical focus calibration).

```bash
# 1. Compile tokens, @layer CSS, pre-rendered <ui-*> templates, JS bundles, and data into dist/
node build.mjs

# 2. Sync & check the design-system catalog skill (zero-drift gate)
node .agents/skills/onstandby-design-system/scripts/sync-catalog.mjs
node .agents/skills/onstandby-design-system/scripts/sync-catalog.mjs --check

# 3. Run design-system compiler, normalization, optical-focus, and gate unit tests
node --test tests/compiler.test.mjs

# 4. Start local dev server + watcher on dist/ (default http://127.0.0.1:8000)
node dev.mjs

# 5. Sync catalog data directly from Google Sheets (auto-calibrates image_focus) & validate schema
node scripts/sync-from-sheet.mjs
node scripts/sync-from-sheet.mjs --verify

# 6. Calibrate or enforce optical focal-point centering on all remote images
node scripts/calibrate-focus.mjs
node scripts/calibrate-focus.mjs --check

# 7. Check that every remote image_url in data/onstandby.json resolves with HTTP 2xx
node scripts/check-images.mjs
```

---

## 6. Deployment & Monitoring Guidelines

- **Production URL:** `https://onstandby.design` (custom domain served from root `/` via GitHub Pages).
- **GitHub Pages (`.github/workflows/pages.yml`):** Validates `scripts/sync-from-sheet.mjs`, `scripts/check-images.mjs`, `scripts/calibrate-focus.mjs`, and `data/onstandby.json`, enforces live optical centering via `node scripts/calibrate-focus.mjs --check`, compiles `dist/` via `node build.mjs`, verifies zero design-system catalog drift (`sync-catalog.mjs --check`), runs `node --test tests/compiler.test.mjs` on PRs and `main`, and deploys `dist/` on pushes to `main`.
- **Automated Broken-Image & Centering Monitoring (`.github/workflows/check-images.yml`):** Runs `node scripts/check-images.mjs` and `node scripts/calibrate-focus.mjs --check` weekly (and on `workflow_dispatch`), failing the workflow if any hotlinked `image_url` returns a non-2xx response or drifts off-center.
- **Branch Discipline:** Keep feature and design-system work on a feature branch (e.g. `feat/*`, `fix/*`) and do not push directly to `main` unless explicitly deploying.
