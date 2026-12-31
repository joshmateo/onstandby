# AGENTS.md: OnStandby Repository, Gallery & Self-Healing Contract

## 1. Single Source of Truth & Sheet Protection (`OnStandby` -> `data/onstandby.json`)

- **Repository / Live Site:** `joshmateo/onstandby` -> `https://onstandby.design` (source-only repo; never hand-edit or commit `dist/`, and never download/commit third-party product images into git).
- **Upstream Google Sheet:** `OnStandby` (`1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o`), tab **`'Desk & Tech'!A1:J`** (`A:I` canonical catalog columns + optional Column `J` `image_url` with `#os-*` art-direction fragments).
- **Mandatory `K1:L10` Scorecard Protection:** **NEVER** read, clear, or overwrite `K1:L10` in `'Desk & Tech'` (live `Summary Scorecard` formulas). Scope Sheet reads to `A1:J` and ignore columns `K:L` (indices `10..11`) on full-tab CSV exports. Any user-requested Sheet edits must target narrow cell ranges inside `A:J` only.

---

## 2. Gallery Architecture, Editorial Voice & Owner Cost HUD

1. **Editorial Voice Contract (Max 3 Card-Face Text Elements):**
   - Photography occupies ~75-80% of every card inside a `4:3` `--plate-bg` (`#f4f4f2`) studio well. Show the quiet top-left `In Rotation` LED badge *only* for `owned` items (`Standby` carries no badge).
   - Render at most **3 text elements** below the well: (1) clean object title (stripped of quantity parentheticals and em-dash suffixes), (2) optional clean price (`$599`, `~$2,500`, `~$65-$110`, omitted when unknown), and (3) maker (`brand`) + clean hostname chip (`us.kef.com ↗`) revealed on hover/focus (suppressed for undecided multi-brand comparisons).
   - **Zero em-dashes (`—`, U+2014)** and **zero ERP chrome** (`Source Sheet`, `Last Synced`, `Schema Contract`, Keep scraps, or `os-XXX` IDs on card faces). Reserve spec pills, notes, and bidirectional pairing links for `<dialog id="inspect-dialog" closedby="any">`.
2. **Universal `14%` Safe-Zone Rule (No Full-Bleed Cards):**
   - Decouple `mix-blend-mode` from outer card padding. Every card enforces `--well-pad: 14%` (`12%` on drawer, `10%` on thumbnails) via `.object-media-stage` (`position: absolute; inset: var(--well-pad); overflow: clip`). Outer `padding: 0` / `--well-pad: 0` overrides and outer `object-fit: cover` are prohibited.
   - Four `.object-media-stage` modes only:
     - `packshot` (default): `object-fit: contain; mix-blend-mode: multiply;` + optional white-point knockout (`contrast`/`brightness`).
     - `alpha`: `object-fit: contain; mix-blend-mode: normal;` for true alpha-transparent cutouts (`fmt=png-alpha`, dark anodized or glowing-screen hardware).
     - `cutout`: natural-aspect `<img>` box with `clip-path: inset(var(--os-inset) round ...)` (+ optional `feather_bottom` mask) and `transform: scale(var(--os-zoom)) translate(var(--os-tx), var(--os-ty))` to slice off severed desk props or 2-up secondary views non-destructively.
     - `mat`: frames unclippable dark or edge-bleeding studio shots inside a `1px`-bordered, `4px`-radius `4:3` archival mat strictly inside the `14%` outer safe-zone margin.
3. **Image Selection Hierarchy:**
   - Prefer (1) Apple SKU / manufacturer alpha cutouts (`store.storeimages.cdn-apple.com/.../is/<SKU>?wid=1600&hei=1600&fmt=png-alpha`), (2) Shopify `/products/<handle>.json` `images[]`, (3) JSON-LD `Product.image`, and (4) high-res `<picture>`/`srcset` gallery frames. **Never** default to social `og:image` banners when gallery assets exist, and always verify framing in a live browser render before locking (`"image_locked": true`).
4. **Owner Cost HUD Contract (`#cost-breakdown`):**
   - Pre-render `<dl class="cost-strip" id="cost-breakdown" hidden aria-hidden="true">` in static HTML (`[hidden] { display: none !important; }`) so public visitors and crawlers never see aggregate dollar totals by default.
   - Sticky beneath `--nav-h` when active, dynamically recomputing `On Standby`, `In Rotation`, and `Total Known` sums against the active category, status, and cabling toggle.
   - Toggled via three paths backed by `localStorage` key `os_show_costs` (wrapped in `try/catch`): (a) `?costs=1` / `?costs=0` (persists preference and immediately scrubs `costs` from the URL bar via `history.replaceState`), (b) `$` (`Shift+4`) outside editable inputs, and (c) `⌘K` search queries matching `cost`, `costs`, `budget`, or `$` (`"Toggle Cost Summary"` action row for iPad/touch).

---

## 3. Schema Contract (`data/onstandby.json`)

Top-level keys in exact order: `["source", "sheet", "synced_at", "items"]`. Items sorted ascending by `os-###` numeric suffix with keys in exact deterministic order:

1. `id`: `/^os-\d{3,}$/` (canonical `os-XXX` only; legacy `#ss-XXX` hashes redirect client-side).
2. `title`: clean non-empty product title (no em-dashes or quantity parentheticals).
3. `brand`: non-empty maker attribution.
4. `category`: `"Desk & Peripherals" | "Hi-Fi Audio" | "Office & Home"`.
5. `status`: `"open" | "owned" | "archived"`.
6. `price_usd`: non-negative finite USD number or `null` (ranges stay in `notes`).
7. `specs`: 3+ comma-separated technical attributes (no em-dashes).
8. `url`: canonical `https://` product page returning HTTP 200 (no `/collections/`, `/search`, `/buy` funnels, generic `/category/` indexes, `?variant=`, or `utm_*`).
9. `image_url`: remote `https://` product image URL or `null` (never self-hosted local paths).
10. `is_packshot` *(optional boolean)*, `image_backdrop` *(optional `"white" | "cool-white" | "light-grey" | "mid-grey"`)*, `image_frame` *(optional `{ mode, blend, inset, radius, zoom, tx, ty, contrast, brightness, feather_bottom }`, also parsed from `#os-*` fragments on `image_url`)*, `image_focus` *(required `{ x, y, position?, shift? }` whenever `image_url` is non-null)*, `image_locked` *(optional `true`)*.
11. `source_domain` (`string | null`), `added_date` (`YYYY-MM-DD`), `notes` (`string`).

---

## 4. Learned Constraints (Hard Cap: 15 Bullets) & The Tomorrow Test

Keep `Learned Constraints` at **15 bullets maximum**. Whenever a new lesson is added at 15/15, promote an existing bullet into Tier 1 (`scripts/verify-catalog.mjs` / `scripts/check-images.mjs` / `compiler/gates.mjs`) or Tier 2 (`scripts/sync-from-sheet.mjs` / `compiler/catalog-model.mjs`) first.

1. **Never combine `filter` and `mix-blend-mode: multiply` on the same DOM element:** iOS/iPadOS 26 WebKit drops blending and renders opaque white boxes; keep `multiply` on `.object-media-stage--blend-multiply` and white-point knockout `filter` on the child `<img>`.
2. **Never set non-zero `padding` on `aspect-ratio: 4 / 3` media wells:** WebKit resolves child `100%` height against the border box and shifts packshots downward; inset `.object-media-stage` via `position: absolute; inset: var(--well-pad)`.
3. **Size `mode: "cutout"` images to their natural bitmap aspect ratio (`inline-size: auto; block-size: auto; max-inline-size: 100%; max-block-size: 100%` without `width`/`height` attributes):** ensures `clip-path: inset(...)` and `mask-image` percentages map 1:1 to real image pixels at every viewport width.
4. **Apple store marketing `*-og-*` / `*-witb-*` PNGs often embed `#FAFAFA` boxes around tiny thumbnails:** inspect Apple SKU slugs (`is/MFEX4?wid=1600&hei=1600&fmt=png-alpha`) and verify true `alpha == 0` outside the hardware with `mode: "alpha"` (`mix-blend-mode: normal`).
5. **Reject panoramic banners (`>1.75:1`), `<800px` thumbnails, and multi-unit filenames (`views`, `lineup`, `all-colors`, `family`, `comparison`, `exploded`, `diagram`, `bundle`)** unless `image_frame` `cutout` explicitly slices a single unit.
6. **Slice floating tabletop slabs (`os-005`) and 2-up secondary views (`os-017`) via `image_frame` / `#os-*` fragments** (`#os-mode=cutout&inset=...&zoom=...&ty=...&levels=...`) instead of falling back to full-bleed `cover`.
7. **Frame unclippable dark or edge-exiting cable shots (`os-003`, `os-010`, `os-026`) with `mode: "mat"`** (`1px` hairline border, `4px` radius) strictly inside the `14%` safe-zone margin.
8. **Suppress auto `image_focus` CSS shifts whenever `image_frame` defines explicit framing overrides (`cutout`, `mat`, `inset`, `zoom`, `tx`, `ty`)** while keeping `image_focus` calibrated in `data/onstandby.json` so CI drift checks pass.
9. **Lock hand-curated imagery with `"image_locked": true`:** `sync-from-sheet.mjs` preserves locked `image_url` + `image_frame` verbatim unless Sheet Column `J` explicitly supplies a replacement URL.
10. **Keep `#cost-breakdown` `hidden` and `aria-hidden="true"` in static HTML and scrub `?costs=*` immediately via `history.replaceState`** so shared URLs and crawlers never expose personal budget totals.
11. **Enforce token purity and zero catalog drift:** zero raw hex/`rgb()`/named colors and zero fallback-less undefined `var(--*)` in `src/styles/*.css`; run `npm run catalog:sync` whenever `src/tokens.json`, `src/styles/*.css`, or `compiler/components/*.mjs` change.
12. **Bot-protected storefronts (`401`/`403`/`429`/`999` on Cambridge Audio / Ergotron) emit `[WARN URL]` in `check-images.mjs`**, while empty URLs, `http://`, checkout funnels, tracking params, `404`/`5xx`, and timeouts hard-fail CI.
13. **Preserve `.agents/rules/design-system.md` parity** whenever token contrast roles, `<dialog closedby="any">`, or media-stage rules evolve.
14. **Automated 8-hour Sheet sync (`.github/workflows/sync-sheet.yml`) runs `--if-changed` and deploys Pages inline:** `GITHUB_TOKEN` commits do not trigger `pages.yml`, and private Sheet CSV URLs return HTTP 200 HTML sign-in pages unless published (`ONSTANDBY_CSV_URL`) or read via `GOOGLE_SERVICE_ACCOUNT_JSON`.
15. **Never combine non-white `image_backdrop` (`cool-white`/`light-grey`/`mid-grey`) with `image_frame` white-point knockout (`contrast`/`brightness`):** `.object-img--backdrop-*` disables blending with sepia/brightness tinting, which under `.object-media-stage--blend-multiply` multiplies off-white `#EFEFEF` into a visible grey box; keep `.object-img--backdrop-*:not(.object-img--levels)` ordered before `.object-img--levels`.

### The Tomorrow Test (Mandatory Closeout Rule)

Before closing out any bug fix, image adjustment, or workaround, ask: *"Could a fresh session repeat this mistake tomorrow?"* If yes, promote the fix in the **same commit** to the highest applicable tier:
- **Tier 1 (Executable Gate):** `scripts/verify-catalog.mjs`, `scripts/check-images.mjs`, `scripts/calibrate-focus.mjs --check`, or `compiler/gates.mjs` (`npm run check`).
- **Tier 2 (Ingest / Build Normalizer):** `scripts/sync-from-sheet.mjs`, `compiler/image-frame.mjs`, or `compiler/catalog-model.mjs`.
- **Tier 3 (`Learned Constraints`):** concise rule above (strictly `<= 15` bullets).

---

## 5. Verification & Sync Commands (Node.js >= 20, Python 3 + Pillow)

Headless behavioral primitives (`theme-toggle`, `dialog`, `toggle-group`) and structural CSS (`@layer opal` via `@joshmateo/opal/structural.css`) are installed from [`@joshmateo/opal`](./node_modules/@joshmateo/opal/OPAL.md) (`npm install`) and staged with content-hashed `<script type="importmap">` + `<link rel="modulepreload">` entries by `build.mjs`. Never hand-edit `node_modules/@joshmateo/opal/` (verified by `npm run opal:check` inside `npm run check`).

```bash
npm install            # Install @joshmateo/opal into node_modules/@joshmateo/opal
npm run check          # Build dist/, run opal:check, Tier 1 verify-catalog gate, catalog drift check, unit tests
npm run opal:check     # Run @joshmateo/opal headless-lint and strict contract-check against dist/styles/main.css
npm run images:check   # Verify HTTP 2xx + perimeter/white-point-knockout/aspect/resolution/URL hygiene across all items
npm run focus:check    # Verify optical focal-point centering calibration across all remote images
npm run sheet:sync     # Pull 'Desk & Tech'!A1:J from Google Sheets (preserving image_locked & K1:L10)
```

Automated sync: `.github/workflows/sync-sheet.yml` runs every 8 hours (`0 */8 * * *`) + manual `workflow_dispatch`, authenticating via GitHub repository secret `ONSTANDBY_CSV_URL` (published `'Desk & Tech'` CSV URL) or `GOOGLE_SERVICE_ACCOUNT_JSON` (read-only GCP service account shared on the Sheet).
