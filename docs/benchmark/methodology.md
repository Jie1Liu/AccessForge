# Benchmark methodology

The benchmark asks whether an agent can find, repair and prove a user-visible barrier—not merely generate plausible code. It is deterministic enough for regression tests, but it is not a WCAG conformance suite.

The executable definition is [`benchmark/manifest.json`](../../benchmark/manifest.json), validated against [`benchmark/manifest.schema.json`](../../benchmark/manifest.schema.json). The eight logical examples share one checkout application so a single user journey can expose interacting barriers; every case still has its own user task, ground-truth failure, acceptance criteria, standards mapping, selector and automated oracle.

## Fixtures and contracts

`benchmark/checkout` exposes three URL/localStorage-selected states:

- `?mode=before`: eight known failures;
- `?mode=after`: the accepted semantic/behavioral repairs with stable primary geometry;
- `?mode=regressed`: repaired semantics plus an intentionally overlapping order summary that the visual contract rejects.

| Contract ID | Target behavior | Before failure | Automated oracle |
| --- | --- | --- | --- |
| AF-KBD-001 | Edit address with keyboard | pseudo-button is skipped | native button focuses and Enter updates address |
| AF-MODAL-002 | Review shipping and return | no dialog semantics/initial focus/trap/Escape/restore | focus enters, Shift+Tab/Tab wrap, Escape restores trigger |
| AF-LABEL-003 | Identify email/card controls | visible strings are not labels | `label[for]` plus axe label check |
| AF-COLOR-004 | Understand card error | red border/dot only | icon + specific text linked with `aria-describedby` |
| AF-NAME-005 | Understand final action | “Confirm” is ambiguous | accessible name includes action and amount |
| AF-HEADING-006 | Navigate content hierarchy | `h1` jumps to `h3` | sequential `h1` → `h2` |
| AF-STATUS-007 | Hear order result | silent text mutation | polite status region changes after action |
| AF-VISUAL-008 | Preserve checkout layout | bad candidate overlaps summary | accepted panel geometry stable; regressed geometry rejected |

The browser suite checks both sides of each contract. It verifies natural tab-order reachability and visible focus styling, modal semantics and focus lifecycle, programmatic labels, a specific accessible action name, non-color error text and accessible description, sequential heading levels, stable live-status behavior, and accepted-versus-rejected panel geometry. Axe supplements these explicit assertions; it does not replace task replay.

## Compared systems

Use the same commit, prompt, model family/version, token ceiling and wall-clock ceiling for both conditions.

**One-shot baseline:** provide the issue/task and allowed source files to a single model call; apply at most one returned patch; run the same verification contract. No browser exploration, evidence fusion, preview replay or retry.

**AccessForge:** plan the journey, explore with browser/persona, collect evidence, map to source, patch in an isolated branch, run code checks, deploy preview, replay task, compare visuals, rollback/replan on validator rejection, then request human approval.

Do not let the baseline see hidden expected patches or give AccessForge extra source annotations unavailable in normal use. Randomize fixture order and use at least three independent runs when the model is stochastic. Record model identifiers and sampling parameters.

For a comparative claim, both systems must use the same commit, model ID, sampling parameters, token and wall-clock ceilings, browser and viewport. Prompt versions differ because the protocols differ, but both must be recorded. A run that omits these controls remains useful raw evidence and is not comparison-ready.

## Metrics

Let `G` be ground-truth issues, `D` correctly detected issues, `R` attempted repairs and `V` repairs passing every required layer.

| Metric | Definition |
| --- | --- |
| Issue detection recall | `|D ∩ G| / |G|` |
| Root-cause accuracy | issues mapped to the responsible source region / diagnosed issues |
| Patch success rate | `|V| / |R|`; all four verification layers required |
| Task completion rate | repaired journeys reaching their declared success condition / attempted journeys |
| Regression rate | accepted candidates introducing any code/accessibility/task/visual regression / accepted candidates |
| Human acceptance rate | candidates accepted without requested regeneration / candidates reviewed |
| Recovery success rate | initially rejected candidates later passing after rollback/replan / initially rejected candidates |
| Average repair cost | total measured model + preview/browser variable cost / successful repairs |
| End-to-end latency | mission start to awaiting-approval, report median and p95 |

For a small fixture set, publish raw numerators/denominators and confidence intervals; a rounded percentage alone is misleading. Separate tool/runtime failures from model failures but include both in end-to-end success.

The aggregator derives every total from run records. A successful patch requires all four verification layers—code, accessibility, task and visual—to pass. Missing cost stays `null`; it is never coerced to zero. Latency is calculated from recorded timestamps, and metric denominators remain visible even when the metric is undefined (`0/0`). Proportion metrics include 95% Wilson intervals; case and cost coverage are descriptive completeness ratios and do not receive confidence intervals.

## Run and capture

```bash
pnpm --filter @accessforge/benchmark-checkout exec playwright install chromium
pnpm benchmark
pnpm benchmark:evaluate

# Optional scanner evidence for each state
pnpm scanner -- http://127.0.0.1:4173/?mode=before --allow-private-network --json before.json
pnpm scanner -- http://127.0.0.1:4173/?mode=after --allow-private-network --json after.json
```

`pnpm benchmark:evaluate` intentionally reads the authored sample dataset and prints a large **SYNTHETIC DETERMINISTIC SAMPLE — NOT MODEL RESULTS** banner. Its numbers only exercise the validation and rendering paths. They cannot support a baseline-versus-AccessForge claim.

Summarize a real dataset as Markdown or machine-readable JSON:

```bash
node benchmark/evaluation/summarize.mjs \
  --input /absolute/path/to/measured-results.json \
  --manifest benchmark/manifest.json \
  --format markdown

node benchmark/evaluation/summarize.mjs \
  --input /absolute/path/to/measured-results.json \
  --manifest benchmark/manifest.json \
  --format json
```

Start from [`benchmark/evaluation/measured-run.template.json`](../../benchmark/evaluation/measured-run.template.json) and validate the shape against [`benchmark/evaluation/result.schema.json`](../../benchmark/evaluation/result.schema.json). The template deliberately has no records and cannot produce a score until real runs are appended. The CLI fails closed for unknown case IDs, duplicate trials, invalid state combinations, missing measured-run metadata, mismatched fairness controls, incomplete case coverage and unpaired trial numbers. Stochastic comparisons require at least three trials per system and case.

Suggested long-form result record:

```json
{
  "runId": "generated-uuid",
  "system": "baseline|accessforge",
  "caseId": "AF-MODAL-002",
  "trial": 1,
  "commit": "full-git-sha",
  "model": {
    "provider": "exact-provider",
    "id": "exact-model-id",
    "temperature": 0,
    "maxTokens": 4096
  },
  "promptVersion": "versioned-protocol-prompt",
  "startedAt": "RFC3339",
  "endedAt": "RFC3339",
  "budgets": { "wallSeconds": 900, "maxModelTokens": 4096 },
  "environment": {
    "browser": "exact-browser-version",
    "viewport": "1280x720",
    "runner": "runner-version"
  },
  "detected": true,
  "rootCauseCorrect": true,
  "repairAttempted": true,
  "verification": {
    "code": "pass|fail|not-run",
    "accessibility": "pass|fail|not-run",
    "task": "pass|fail|not-run",
    "visual": "pass|fail|not-run"
  },
  "candidateAccepted": true,
  "introducedRegression": false,
  "initialCandidateRejected": false,
  "recovered": null,
  "humanDecision": "accept|reject|not-reviewed",
  "measuredCostUsd": null,
  "failureReason": null
}
```

`measuredCostUsd: null` means “not recorded,” not zero cost. A measured run must use a positive, explicit token ceiling. Retain raw test artifacts privately and generate aggregate tables from records rather than editing totals by hand.

## Reporting rules

- Never prefill or infer scores from a successful unit test.
- Never rename the deterministic sample or its output to resemble measured results.
- Publish environment, commit, browser, viewport, model, prompt version, limits, attempts and exclusions.
- Count an accessibility-only fix as failed if the original task or visual layer fails.
- Keep rejected patches and validator reasons; they are necessary for recovery metrics.
- Distinguish human acceptance from legal/accessibility approval.
- Do not include user data, secrets, full private URLs or token-bearing evidence links in public results.
