# Prototype Instructions

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

## Current product decisions

- The selected purple, compact Product 360 workbench remains the visual source of truth; functional extensions should reuse its cards, tables, tabs, and modal language.
- First release is local-first with SQLite. Product is the primary object; selection research, Listing analysis, keywords, imported operating snapshots, tasks, and decisions are linked through it.
- Lingxing is the execution system of record for SKU, order, procurement, supplier, inventory, replenishment, advertising, sales, settlement, profit, and logistics data. Amazon Product OS is the research and operating-decision workbench.
- External operating data enters only as auditable, read-only snapshots with source, period, currency, import batch, freshness, and rollback history.
- Product detail should be treated as a decision hub: grouped product context, stage gates, linked analysis, editable research fields, filtered audit history, and field-level rollback remain inside the product context.
- The product workbench should not contain display-only action controls: existing buttons must trigger a local action, a linked module, a detail view, or an explicit import/edit flow.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.
