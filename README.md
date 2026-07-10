# AccessForge

**From accessibility issue to verified pull request.**

[中文说明](README.zh-CN.md) · [Architecture](docs/architecture/overview.md) · [Threat model](docs/security/threat-model.md) · [Alibaba Cloud deployment](docs/deployment/alibaba-cloud.md) · [Benchmark method](docs/benchmark/methodology.md)

AccessForge is an autonomous accessibility repair agent. It explores a user journey with a real browser, combines behavioral, DOM, visual and source evidence, proposes a minimal patch, validates the original task again, and stops for human approval before creating a draft pull request.

> AccessForge is an engineering aid, not an accessibility certification service. Automated checks and agent evidence cannot establish WCAG conformance or legal compliance. A qualified human review remains required.

## What is in this repository

| Area | Purpose |
| --- | --- |
| `apps/web` | Next.js control center for missions, evidence, diffs and approval |
| `apps/api` | FastAPI orchestration state machine, persistence, SSE progress and safety gates |
| `packages/contracts` | Shared TypeScript contracts |
| `packages/scanner` | Safety-bounded Playwright + axe JSON evidence CLI |
| `benchmark/checkout` | Deterministic before/after/rejected-regression checkout fixture |
| `infra` | Local containers and Alibaba Cloud FC3 Terraform |
| `docs` | Architecture, operations, security, benchmark and demo material |

The default API adapter is deterministic demo mode: it demonstrates exploration, an intentionally unsafe first patch, validator rejection, rollback, a safer `:focus-visible` repair, four-layer verification and human approval without writing to an external repository. Real browser, model, repository, preview, artifact and GitHub adapters are opt-in and fail closed when configuration is missing.

## Architecture

```mermaid
flowchart LR
  U["Developer"] --> W["Next.js Control Center"]
  W -->|"REST + SSE"| A["FastAPI Orchestrator"]
  A --> S["Mission state machine"]
  S --> Q["Qwen Model Studio"]
  S --> T["Tool execution boundary"]
  T --> B["Playwright + axe"]
  T --> G["Isolated Git worktree / GitHub"]
  T --> P["Preview validator"]
  A --> R[("PostgreSQL / RDS")]
  A --> O[("Evidence / OSS")]
  A --> L["SLS audit logs"]
  S --> H{"Human approval"}
  H -->|"approved"| D["Draft PR only"]
  H -->|"rejected"| S
```

The full trust boundaries, transitions and data flow are in [the architecture document](docs/architecture/overview.md).

## Quick start

Prerequisites: Node.js 20.19+, Corepack/pnpm, Python 3.11+ with [uv](https://docs.astral.sh/uv/), and Chromium for browser tests. Docker is optional.

### Native development

```bash
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local

# Before starting the web app, choose exactly one local authentication setup:
# - set ACCESSFORGE_AUTH_DISABLED=true in apps/web/.env.local (local/test only), or
# - set independent 32+ byte ACCESSFORGE_CONSOLE_ACCESS_TOKEN and
#   ACCESSFORGE_SESSION_SECRET values there.

# Terminal 1: API
uv sync --project apps/api --extra dev --extra artifacts --extra postgres
pnpm --filter @accessforge/scanner build
pnpm dev:api

# Terminal 2: control center + benchmark
pnpm dev
```

Open:

- Control center: `http://localhost:3000`
- API docs: `http://localhost:8000/docs`
- Checkout benchmark: `http://127.0.0.1:4173/?mode=before`

The development API can auto-create its schema with `ACCESSFORGE_AUTO_CREATE_SCHEMA=true`. Production must set it to `false` and run Alembic as a controlled release step. Console authentication does not silently turn off when its secrets are blank: protected web routes fail closed (503/configuration error) until the two secrets are configured, unless the explicit development-only bypass above is enabled.

### Docker Compose

```bash
cp .env.example .env
# Replace all change-me values, then set independent 32+ byte
# ACCESSFORGE_CONSOLE_ACCESS_TOKEN and ACCESSFORGE_SESSION_SECRET values.
docker compose up --build
```

This starts `web`, `api`, PostgreSQL and private MinIO storage. PostgreSQL and MinIO bind to loopback; the application ports are 3000 and 8000. Compose is a developer topology, not a hardened public deployment.

The live container builds with `NEXT_PUBLIC_API_URL=/api/accessforge`, so browser calls go through the same-origin Next.js server proxy and bearer tokens remain server-side. `API_INTERNAL_URL` is server-only and points that proxy at the API. Set `NEXT_PUBLIC_API_URL=` only when intentionally building the self-contained front-end demo; a public absolute API URL bypasses this protection and is not a production configuration. Because `NEXT_PUBLIC_` values are compiled into the browser bundle, changing that variable only at container runtime has no effect; rebuild the web image.

Console authentication is fail-closed. Set independent 32+ byte `ACCESSFORGE_CONSOLE_ACCESS_TOKEN` and `ACCESSFORGE_SESSION_SECRET` values; `ACCESSFORGE_SESSION_TTL_SECONDS` accepts 300–28800 seconds. `ACCESSFORGE_AUTH_DISABLED=true` is an explicit local/test escape hatch and is rejected when `ACCESSFORGE_ENVIRONMENT=production`. A production-optimized Next.js image may still run in declared development mode because the AccessForge environment takes precedence over `NODE_ENV`; declare it deliberately and never infer production safety from the build mode alone.

## Three-minute demo

1. Open the checkout benchmark in `before` mode and show that keyboard focus skips “Edit delivery address”; open the broken modal.
2. Create a mission: “Make checkout usable with a keyboard. Do not change the visual design. Create a pull request, but do not merge it.”
3. Show Explore → Detect → Diagnose and the fused evidence pack.
4. Let the validator reject the deliberately unsafe first patch that removes visible focus, then show rollback and replanning.
5. Open `?mode=after`, replay Tab/Shift+Tab/Escape, and show code, accessibility, task and visual checks passing.
6. Review the diff and evidence. Approve only at the end; the workflow may create a draft PR but has no merge operation.

See [the timed script](docs/demo-script.md) for exact narration and shots.

## Scanner CLI

```bash
pnpm scanner -- https://example.com --pretty

# Private/loopback access is an explicit local-only exception:
pnpm scanner -- http://127.0.0.1:4173/?mode=before \
  --allow-private-network \
  --artifact-root ./artifacts/scanner \
  --json before.json \
  --pretty
```

The scanner rejects non-HTTP protocols, URL credentials and non-public network destinations by default; it rechecks DNS per request and enforces redirect, time, DOM, page-height and artifact-size limits. Its planner-facing DOM summary contains at most 100 interactive elements and never reads form values; axe HTML snippets mask secret-bearing attributes before serialization. Screenshots and visible text can still contain personal data. Application checks are only one layer—run untrusted targets in an isolated container with outbound network policy. Details are in [`packages/scanner/README.md`](packages/scanner/README.md).

## Benchmark

`benchmark/checkout` provides eight stable repair contracts: keyboard reachability, modal focus trap/restore, form labels, non-color error messaging, clear action naming, heading order, dynamic status announcements and visual-regression rejection.

```bash
pnpm --filter @accessforge/benchmark-checkout exec playwright install chromium
pnpm benchmark
```

Report measured results only. The repository intentionally ships no invented score. The evaluation protocol compares a one-shot baseline with the full AccessForge workflow using:

- issue detection recall;
- root-cause accuracy;
- patch success and task completion rate;
- regression and recovery success rate;
- human acceptance rate;
- average successful-repair cost and latency.

Definitions and result schemas are in [benchmark methodology](docs/benchmark/methodology.md).

## Verification

```bash
# JavaScript/TypeScript workspaces
pnpm check

# Python lint, tests and strict typing
pnpm check:api

# Both
pnpm check:all
```

Playwright tests are intentionally separate because they install a browser: run `pnpm --filter @accessforge/scanner test:browser` for the scanner integration contract and `pnpm benchmark` for the checkout suite.

## Production configuration

The reference cloud path runs the API as an Alibaba Cloud Function Compute 3.0 custom container and uses same-region ACR Enterprise, RDS PostgreSQL, private OSS and SLS. Start with [the deployment guide](docs/deployment/alibaba-cloud.md) and review a Terraform plan before creating billable resources.

Critical settings for a durable real-mode topology are below. The bundled FC Terraform reference uses only the storage/control-plane subset, forces deterministic demo mode, and deliberately has no Qwen, GitHub, preview or trusted-local repository secret inputs.

| Variable | Production expectation |
| --- | --- |
| `ACCESSFORGE_ENVIRONMENT` | `production` |
| `ACCESSFORGE_DATABASE_URL` | private RDS PostgreSQL URL; run Alembic first |
| `ACCESSFORGE_CORS_ORIGINS` | exact JSON array; no wildcard |
| `ACCESSFORGE_ALLOW_PRIVATE_NETWORKS` | `false` |
| `ACCESSFORGE_AUTO_CREATE_SCHEMA` | `false` |
| `ACCESSFORGE_EXECUTION_MODE` | `request` for request-scoped/FC execution |
| `ACCESSFORGE_MISSION_MAX_SECONDS` | below the platform timeout; the reference uses 840 seconds with a 900-second FC timeout |
| `QWEN_BASE_URL` | workspace-specific, region-matched Model Studio compatible endpoint |
| `QWEN_API_KEY` | short-scope secret; never commit it or bake it into an image |
| `ACCESSFORGE_GITHUB_TOKEN` | preferably a short-lived GitHub App token with repository allowlisting |
| `ACCESSFORGE_PREVIEW_WEBHOOK_URL` | credential-free HTTPS endpoint for an external isolated preview service; required outside demo |
| `ACCESSFORGE_PREVIEW_WEBHOOK_ALLOWED_HOSTS` | exact JSON host allowlist for the preview endpoint |
| `ACCESSFORGE_PREVIEW_WEBHOOK_TOKEN` | independent high-entropy server-to-server preview credential; required outside demo and never exposed to browser or repository checks |
| `ACCESSFORGE_CONSOLE_ACCESS_TOKEN` | independent operator login token of at least 32 UTF-8 bytes; server-only |
| `ACCESSFORGE_SESSION_SECRET` | separate 32+ byte HMAC session-signing secret; never reuse the console token |
| `ACCESSFORGE_SESSION_TTL_SECONDS` | console session lifetime from 300 to 28800 seconds |
| `ACCESSFORGE_AUTH_DISABLED` | `false`; `true` is allowed only for explicit local/test use and rejected in production |
| `ACCESSFORGE_API_BEARER_TOKEN` | 32+ character server-side secret for mission reads and mutations; never use a `NEXT_PUBLIC_` variable |
| `ACCESSFORGE_ARTIFACT_BEARER_TOKEN` | high-entropy server-side secret for direct artifact reads; never expose it to browser code or logs |
| `ACCESSFORGE_REPOSITORY_TRUSTED_LOCAL` | `false` unless a single-tenant operator explicitly trusts the mounted local repository |
| `ACCESSFORGE_DEMO_MODE` | the current FC Terraform reference requires `true`; use `false` only on a topology with a persistent external repository executor and preview service |

OSS evidence must remain private and be read through the authenticated API and same-origin server proxy as a bounded stream; storage URLs and signatures stay server-side. External writes require explicit mission permission, passed verification and persisted human approval. AccessForge creates draft PRs only and does not merge.

The bundled LocalGit executor runs repository-owned build scripts and is therefore only suitable for an explicitly enabled, single-tenant trusted repository on durable compute. Target processes must receive a minimal scrubbed environment—never Qwen, GitHub, preview-webhook, OSS, database, Alibaba Cloud or control-plane bearer credentials. FC cannot retain the staged branch across the human-approval boundary, so its Terraform stack is deliberately demo-only and fails the plan for `demo_mode=false`.

## Current limits

- React/Next.js and GitHub are the intended first integration targets.
- Chrome/Chromium and keyboard-first journeys are the primary validated persona.
- The benchmark covers common form, modal, focus, structure, announcement and visual failures—not every WCAG criterion or disability experience.
- Source mapping and preview deployment depend on repository-specific build metadata.
- Model output is non-deterministic; verification gates reduce risk but do not make it infallible.
- DNS checks reduce SSRF risk but cannot replace a deny-by-default egress proxy or network policy.
- No automatic production modification, merge, or compliance claim is supported.

## Contributing and license

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) before opening a change. Licensed under [Apache-2.0](LICENSE).
