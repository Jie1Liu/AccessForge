# `@accessforge/scanner`

This CLI captures a bounded evidence snapshot for one HTTP(S) page:

- axe-core violations;
- a keyboard `Tab` focus trace;
- a small DOM/heading/form summary with at most 100 journey-ready interactive elements;
- a full-page PNG screenshot;
- navigation and policy metadata as JSON.

```bash
pnpm --filter @accessforge/scanner build
pnpm scanner -- https://example.com --pretty
```

Local benchmark targets are private-network URLs, so they require an explicit escape hatch:

```bash
pnpm scanner -- http://127.0.0.1:4173 \
  --allow-private-network \
  --journey-plan ./benchmark/checkout/journeys/order-confirmation.json \
  --artifact-root ./artifacts/scanner \
  --json report.json \
  --pretty
```

Relative `--artifact-root` paths are resolved from the directory where the user invoked pnpm (`INIT_CWD`), not from the workspace package directory. `--json` is then resolved under that root; traversal and absolute paths outside it are rejected. By default the scanner rejects non-HTTP protocols, embedded URL credentials, localhost, RFC1918, link-local, loopback, reserved and mixed public/private DNS responses. DNS is checked again for every browser request. Production deployments must also enforce an outbound firewall/proxy because application-level DNS validation cannot eliminate every DNS time-of-check/time-of-use race.

The CLI has explicit redirect, navigation, total runtime, declared response, serialized DOM, screenshot byte, page-height and focus-step limits. A tall page gets a viewport-only screenshot before Playwright allocates a full-page bitmap. `Content-Length` is only an early rejection signal; the serialized DOM limit is the enforceable main-document bound after navigation. Run the scanner in an isolated container with CPU, memory, process and egress limits when targets are untrusted.

`page.dom.interactiveElements` contains only bounded `tag`, `type`, `role`, accessible name, stable `selector`, and optional `placeholder` fields. Selectors prefer unique `id`, `data-testid`, and `name` attributes before a bounded CSS fallback. Hidden controls are excluded, and the summary never reads or serializes a form control's current value or `defaultValue`. axe node snippets also mask `value`, `srcdoc`, `nonce`, token, password, credential, API-key, and secret-bearing attributes before JSON serialization. Screenshots and visible page text can still contain personal data, so evidence must remain private and follow a retention policy.

## Journey plans

`--journey-plan` accepts a strict JSON file no larger than 64 KiB. The exact wire format is:

```json
{
  "version": "1.0",
  "steps": [
    { "id": "open", "action": "click", "selector": "#checkout", "timeoutMs": 2000 },
    { "id": "email", "action": "fill", "selector": "#email", "value": "synthetic@example.invalid" },
    { "id": "continue", "action": "press", "key": "Enter", "selector": "#checkout" },
    { "id": "done", "action": "assert_text", "selector": "#status", "text": "Complete", "match": "contains" }
  ]
}
```

Allowed actions are `click`, `fill`, `press`, `select`, `check`, `assert_visible`, `assert_text`, and `assert_url`. `match` is `contains` or `equals`; keys are limited to `Tab`, `Shift+Tab`, `Enter`, `Escape`, `Space`, `ArrowUp`, and `ArrowDown`. Plans contain 1–30 steps, at least one non-assert user action, and a final outcome assertion; per-step timeouts are 100–10000 ms and the scanner's hard total deadline still bounds the full plan. Root/wildcard selectors, uninformative text checks, root-only URL checks, unknown fields/actions, duplicate IDs, invalid files and oversized values fail before the browser starts. Production evaluation must additionally prove the same plan fails before a candidate and passes after it; a passing assertion alone is not repair evidence.

Steps run sequentially on the scanned page before axe and screenshot capture. An action/assertion failure remains a successful evidence scan with `journey.taskCompleted=false` and a bounded `failedStep`; malformed plans are hard errors. `fill` values and assertion values are never copied into the journey trace. Use synthetic input because the resulting page and screenshot are still evidence artifacts.

Run unit contracts with `pnpm --filter @accessforge/scanner test`. After installing Playwright Chromium, run `pnpm --filter @accessforge/scanner test:browser` to exercise both DOM minimization and a complete local journey/axe/screenshot scan.
