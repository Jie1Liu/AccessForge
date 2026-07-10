# Checkout benchmark

This deterministic React/Vite site is intentionally broken in `before` mode and repaired in `after` mode. `regressed` keeps the semantic repairs but introduces a visible layout collision so a visual validator has a known rejection case.

```bash
pnpm --filter @accessforge/benchmark-checkout dev
# http://127.0.0.1:4173/?mode=before
# http://127.0.0.1:4173/?mode=after
# http://127.0.0.1:4173/?mode=regressed
```

The selector is persisted in `localStorage`; the query parameter always wins. The benchmark has no network dependency and does not process real payment details.

The machine-readable source of truth is [`../manifest.json`](../manifest.json). It declares each fixture's user task, failure condition, acceptance criteria, standards mapping, selector and oracle; [`../manifest.schema.json`](../manifest.schema.json) defines its JSON shape.

| Contract | Before | Repair acceptance criterion | Primary WCAG mapping |
| --- | --- | --- | --- |
| Keyboard focus | `role=button` span is absent from the tab order | Native button is reachable and Enter activates it | 2.1.1, 2.4.3 |
| Modal | No initial focus, trap, Escape handling, or focus restore | Focus enters modal, Tab/Shift+Tab loop, Escape closes, trigger regains focus | 2.1.2, 2.4.3 |
| Form labels | Visible text is not programmatically associated | `label[for]` names each control | 1.3.1, 3.3.2 |
| Color-only error | Red border/dot is the only error cue | Icon and specific text are linked by `aria-describedby` | 1.4.1, 3.3.1 |
| Action name | Button says only “Confirm” | Name communicates action and amount | 2.4.6 |
| Heading order | `h1` jumps to `h3` | Sequential `h1` → `h2` structure | 1.3.1, 2.4.6 |
| Dynamic status | Text changes silently | Polite `role=status` live region announces completion | 4.1.3 |
| Visual regression | Candidate can move/overlap the order summary | Accepted repair preserves panel geometry; bad candidate is rejected | AccessForge visual guard (not a standalone WCAG claim) |

Run the contracts:

```bash
pnpm --filter @accessforge/benchmark-checkout exec playwright install chromium
pnpm --filter @accessforge/benchmark-checkout test:e2e
pnpm --filter @accessforge/benchmark-checkout test
```

The scanner can replay the included bounded task contract against `?mode=after` with `--journey-plan benchmark/checkout/journeys/order-confirmation.json`.

The browser suite exercises both the broken and repaired side of every contract and rejects the known layout regression. The tests combine explicit behavioral assertions with axe. A passing benchmark is evidence for these fixtures only; it is not a WCAG conformance claim or accessibility certification.

The baseline-versus-workflow aggregator lives in [`../evaluation/summarize.mjs`](../evaluation/summarize.mjs). To prove its validation and rendering paths without inventing model results, run:

```bash
pnpm benchmark:evaluate
```

That command uses a deliberately incomplete authored fixture and marks the output **SYNTHETIC DETERMINISTIC SAMPLE — NOT MODEL RESULTS, NOT PUBLISHABLE**. For real evaluation, populate [`../evaluation/measured-run.template.json`](../evaluation/measured-run.template.json) from actual executions and pass it to the aggregator. See [`../../docs/benchmark/methodology.md`](../../docs/benchmark/methodology.md) for controls, metrics, schema and reporting rules.
