# OnStandby

Live site: [https://onstandby.design](https://onstandby.design)

An image-first, tactile Swiss object gallery (`joshmateo/onstandby`) showcasing hardware, Hi-Fi audio gear, and home objects on Josh Mateo's radar or in daily rotation. Synced one-way from the **OnStandby** Google Sheet (`Desk & Tech` tab) into `data/onstandby.json` and compiled via a zero-dependency design system (`src/tokens.json`, `@layer` CSS, build-time `<ui-*>` pre-rendering, and `build.mjs` -> `dist/`).

## Design & Editorial Guardrails

- **Image-First Cards (Max 3 Text Elements):** Each gallery card leads with a `4:3` studio plinth well (`~75-80%` of the card) and keeps the caption below to clean object name, optional clean price, and brand + subtle outbound domain chip (`us.kef.com ↗`). Full specifications (as scannable pills), sanitized notes, and paired object cross-links live inside the slide-over inspection drawer (`#os-XXX`).
- **Clean Outbound Links:** Tracking and `?variant=` query params are stripped, checkout-funnel URLs (`/buy.html`, `/shop/buy-home/...`) are rewritten to canonical maker overview pages, undecided multi-brand comparisons suppress outbound links, and links display their clean hostname rather than generic CTA labels.
- **Zero-Em-Dash & No-KPI-Ledger Copy:** No em-dashes (`—`), no KPI dollar totals, no database/pipeline banners, and no multi-column legal disclaimer grids in the public UI.
- **Pre-Rendered Static First Paint:** `build.mjs` normalizes `data/onstandby.json` via `compiler/catalog-model.mjs` and pre-renders every gallery card into `dist/index.html` at build time so initial render is instant; client JS hydrates URL-synced filtering, `⌘K` / `/` search, and the inspection drawer.

## Licensing & Imagery

This repository contains **only source code and factual catalog metadata** licensed under the [MIT License](./LICENSE). No third-party product images are stored or re-hosted in git. Product photography is hotlinked directly from official manufacturer or authorized dealer CDNs with WebKit-safe CSS plinth harmonization, architectural typographic fallback plates, maker attribution, and weekly automated link verification (`node scripts/check-images.mjs`).

## Architecture

- **`src/tokens.json`**: Primitive palette, typography, spacing, motion, `Paper` & `Ink` semantic themes, and WCAG 2.2 AA contrast contracts.
- **`@joshmateo/opal` & `src/styles/{base,layout,components,utilities}.css`**: Headless `@joshmateo/opal` (`v0.1.0`) primitives (`theme-toggle`, `dialog`, `toggle-group` in `node_modules/@joshmateo/opal/OPAL.md`) plus token-pure CSS cascade layers (`@layer opal, tokens, base, layout, components, utilities`).
- **`compiler/catalog-model.mjs` & `compiler/components/`**: Deterministic string/link normalization, accessory cross-linking, and build-time `<ui-*>` pre-rendering (`<ui-layout>`, `<ui-hero>`, `<ui-gallery>`).
- **`data/onstandby.json` & `scripts/`**: Canonical catalog payload synced via `scripts/sync-from-sheet.mjs` and verified via `scripts/check-images.mjs`.

## Commands

```bash
npm install            # Install @joshmateo/opal into node_modules/@joshmateo/opal
npm run build          # Compile src/ + data/ + staged @joshmateo/opal primitives into dist/
npm run dev            # Watch src/, compiler/, and data/ and serve dist/ at http://127.0.0.1:8000
npm test               # Run compiler, normalization, contrast, Opal, and catalog zero-drift tests
npm run check          # Full CI gate: build, opal:check, verify:catalog, catalog:check, and unit tests
npm run opal:check     # Run @joshmateo/opal headless-lint and strict contract-check against dist/styles/main.css
npm run catalog:sync   # Refresh .agents/skills/onstandby-design-system/references/catalog.md
npm run sheet:verify   # Validate data/onstandby.json schema, remote URLs, and required image_focus
npm run focus:calibrate # Measure remote images and calibrate optical centering (image_focus)
npm run focus:check    # CI gate: verify every remote image is optically centered within tolerance
npm run images:check   # Verify every remote image_url resolves with HTTP 2xx
```

See [`AGENTS.md`](./AGENTS.md), [`node_modules/@joshmateo/opal/OPAL.md`](./node_modules/@joshmateo/opal/OPAL.md), and [`.agents/rules/design-system.md`](./.agents/rules/design-system.md) for full schema, Sheet protection, provenance, and design-system contracts.
