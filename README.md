# OnStandby

Live site: [https://onstandby.design](https://onstandby.design)

Swiss-editorial hardware, desk peripherals, Hi-Fi audio, and office equipment ledger (`joshmateo/onstandby`) synced from the **OnStandby** Google Sheet (`Desk & Tech` tab) into `data/onstandby.json` and compiled via a zero-dependency design system (`src/tokens.json`, `@layer` CSS, `<ui-*>` shell components, and `build.mjs` → `dist/`).

## Licensing & Imagery

This repository contains **only source code and factual catalog metadata** licensed under the [MIT License](./LICENSE). No third-party product images are stored or re-hosted in git—product photography is hotlinked directly from official manufacturer or authorized dealer CDNs with CSS plinth harmonization, resilient typographic fallback cards, brand attribution, and weekly automated link verification (`node scripts/check-images.mjs`).

## Architecture

- **`src/tokens.json`** — Primitive palette, typography, spacing, motion, `Paper` & `Ink` semantic themes, and WCAG 2.2 AA contrast contracts.
- **`src/styles/{base,layout,components,utilities}.css`** — Token-pure CSS cascade layers (`@layer tokens, base, layout, components, utilities`).
- **`src/pages/index.html` & `compiler/components/`** — Build-time `<ui-*>` components rendering the fixed 12-column responsive masthead, mechanical Ink/Paper switch, `⌘K` / `/` search dialog, catalog feed, and structured colophon footer.
- **`data/onstandby.json` & `scripts/`** — Canonical catalog payload synced via `scripts/sync-from-sheet.mjs` and verified via `scripts/check-images.mjs`.

## Commands

```bash
npm run build          # Compile src/ + data/ into dist/ and validate all quality gates
npm run dev            # Watch src/, compiler/, and data/ and serve dist/ at http://127.0.0.1:8000
npm test               # Run compiler, token, contrast, and catalog zero-drift tests
npm run catalog:sync   # Refresh .agents/skills/onstandby-design-system/references/catalog.md
npm run sheet:verify   # Validate data/onstandby.json schema and remote HTTPS image URLs
npm run images:check   # Verify every remote image_url resolves with HTTP 2xx
```

See [`AGENTS.md`](./AGENTS.md) and [`.agents/rules/design-system.md`](./.agents/rules/design-system.md) for full schema, Sheet protection, provenance, and design-system contracts.
