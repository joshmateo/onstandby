---
name: onstandby-design-system
description: >-
  On-demand lookup skill for the OnStandby auto-generated design system catalog
  (primitive tokens, Paper vs. Ink semantic tokens, WCAG 2.2 AA contrast roles,
  active <ui-*> components, and @layer CSS layer sizes). Use when inspecting or
  modifying src/tokens.json, src/styles/*.css, or compiler/components/*.mjs.
---

# OnStandby Design System Catalog (Lookup Skill)

Follow [`AGENTS.md`](../../../../AGENTS.md) and [`.agents/rules/design-system.md`](../../../rules/design-system.md) for global repository and design-system guardrails. This skill provides progressive-disclosure access to the auto-generated token, component, and layer inventory.

- **Live Inventory:** Read [references/catalog.md](./references/catalog.md) for exact primitive values, Paper vs. Ink semantic token mappings, WCAG 2.2 AA contrast roles and measured ratios, active `<ui-*>` component attributes, and `src/styles/*.css` layer sizes.
- **Keep Synced:** After changing `src/tokens.json`, `src/styles/*.css`, or `compiler/components/*.mjs`, run:
  ```bash
  node .agents/skills/onstandby-design-system/scripts/sync-catalog.mjs
  node .agents/skills/onstandby-design-system/scripts/sync-catalog.mjs --check
  ```
  `npm test` (`node --test tests/compiler.test.mjs`) enforces zero drift between the source files and `references/catalog.md`.
