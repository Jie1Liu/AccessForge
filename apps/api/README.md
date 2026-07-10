# AccessForge API

FastAPI orchestration service for AccessForge. It persists missions, issues, evidence, audit
events and approvals; runs the deterministic repair demo; streams progress over SSE; and gates
all external publication behind passed verification and human approval.

## Run locally

Requires Python 3.11+.

```bash
cd apps/api
python -m venv .venv
source .venv/bin/activate
pip install -e '.[dev]'
cp .env.example .env
alembic upgrade head
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

The example environment enables `ACCESSFORGE_AUTO_CREATE_SCHEMA=true` for a convenient local
demo. Production rejects that setting: use `alembic upgrade head` and leave it false.

- API docs: `http://localhost:8000/docs`
- Liveness: `GET /health`
- Readiness: `GET /ready` (returns 503 when the database is unavailable)
- Versioned health: `GET /api/v1/health`

## Mission API

Create payload:

```json
{
  "website_url": "https://shop.example.com/checkout",
  "repository_url": "https://github.com/example/shop",
  "journey": "Complete checkout using only the keyboard",
  "persona": "keyboard-only user",
  "constraints": ["Do not change the visual design", "Do not merge automatically"],
  "allow_pull_request": true
}
```

Key endpoints:

```text
GET    /api/v1/missions
POST   /api/v1/missions
GET    /api/v1/missions/{id}
POST   /api/v1/missions/{id}/start
POST   /api/v1/missions/{id}/approve
POST   /api/v1/missions/{id}/reject
POST   /api/v1/missions/{id}/regenerate
POST   /api/v1/missions/{id}/create-pr
GET    /api/v1/missions/{id}/events
GET    /api/v1/missions/{id}/events/stream
```

`Idempotency-Key` is supported by mission creation and regeneration. Start, approve, reject and
create-PR are state-idempotent. Errors use `application/problem+json`.

The persistent state machine is:

```text
draft -> planning -> exploring -> detecting -> diagnosing -> patching
      -> deploying -> verifying -> awaiting_approval -> creating_pr -> completed
```

Failure, cancellation and verification-driven `verifying -> patching` recovery are explicit
transitions. The demo intentionally produces an unsafe first patch, rejects it, records rollback
evidence, creates a safer `:focus-visible` repair, verifies four layers, and stops at human review.

Real task verification uses a persisted, auditable journey plan. Qwen may propose at most 30 steps
from a closed DSL (`click`, `fill`, `press`, `select`, `check`, and three assertion actions), but
Pydantic rejects unknown actions, arbitrary keys, scripts, oversized values and plans without a
success assertion. The exact same plan is sent to the bounded scanner before and after repair via a
mode-`0600` temporary JSON file—form values never appear in process arguments or persisted traces.
Task verification passes only when the persisted baseline failed and the repaired scan reports both
plan completion and a successful assertion; visual-model output cannot override either task replay.

## Safety model

- Website URLs are restricted to HTTP(S); production resolves DNS and rejects loopback, RFC1918,
  link-local, reserved and metadata targets. Browser adapters repeat the check at fetch time.
- Repository URLs must be HTTPS and use a host in `ACCESSFORGE_GITHUB_ALLOWED_HOSTS`.
- A PR requires `allow_pull_request=true`, a passed verification contract and persisted human
  approval. PRs are always draft.
- Production requires 32+ character `ACCESSFORGE_API_BEARER_TOKEN` and
  `ACCESSFORGE_ARTIFACT_BEARER_TOKEN` values. Approval cannot be forged by an anonymous caller;
  liveness/readiness remain unauthenticated.
- There is deliberately no merge API and no force-push behavior.
- Evidence served from local storage is attachment-only with `nosniff` and CSP sandbox headers.
- Clients fetch evidence with an `Authorization: Bearer ...` header. Secrets are represented as
  `SecretStr` and never logged.
- Interrupted demo tasks resume idempotently. Interrupted real/external-write stages fail safe and
  emit a retriable recovery audit event instead of blindly repeating side effects.

## Adapters

Demo mode is the default and is deterministic/safe. Real adapter configuration is fail-closed:

- Qwen: `QWEN_API_KEY`, workspace-specific `QWEN_BASE_URL`, planner and vision model names.
- Browser: configure `ACCESSFORGE_SCANNER_COMMAND` to the built `@accessforge/scanner` CLI. The
  Node scanner owns Playwright/Chromium, axe-core, redirect/subresource network guards and bounded
  evidence limits, and must support `--journey-plan`. Real mode fails at startup when this
  capability is unavailable.
- Repository: an explicitly managed isolated Git clone whose origin must exactly match the mission
  URL. Local command execution is single-tenant/trusted-repository only; real production refuses it
  unless `ACCESSFORGE_REPOSITORY_TRUSTED_LOCAL=true`. Checks receive a minimal environment with no
  AccessForge, Qwen, GitHub, OSS, Alibaba RAM, AWS or database credentials. The external-executor
  configuration surface is reserved and fails closed until a hardened adapter is provided. A
  process-wide repository lock serializes mutation of the fixed clone; another mission encounters
  a dirty clone and fails closed instead of switching or overwriting it. PostgreSQL row locks also
  reject a second active/waiting mission before it can claim the single trusted clone.
- Preview: credential-free HTTPS `ACCESSFORGE_PREVIEW_WEBHOOK_URL`, exact
  `ACCESSFORGE_PREVIEW_WEBHOOK_ALLOWED_HOSTS`, and independent
  `ACCESSFORGE_PREVIEW_WEBHOOK_TOKEN`. Provider deployment identity is persisted internally and
  bound to the patch digest/attempt so rollback never substitutes the public preview URL.
- GitHub: `ACCESSFORGE_GITHUB_TOKEN`; only draft PR creation is exposed.
- Evidence: local storage, or install `.[artifacts]` and configure S3-compatible/Alibaba Cloud OSS
  fields. The API persists only opaque same-origin artifact paths and streams bounded authenticated
  artifact bytes; S3 signatures never reach browsers, mission data or logs. Internal adapters can
  still mint short-lived V4 URLs for trusted service-to-service use. Alibaba FC temporary RAM-role
  credentials and OSS virtual-hosted addressing are supported.

Qwen's compatible-mode base URL is intentionally not hard-coded because Model Studio uses
workspace- and region-specific endpoints.

## Database and tests

SQLite (`aiosqlite`) is the default. PostgreSQL URLs are normalized to `postgresql+asyncpg`; install
`.[postgres]` for production.

Production rejects SQLite because cross-instance state transitions rely on PostgreSQL row locks.
Each autonomous stage holds a mission row lock through its bounded external calls and commit;
mutating HTTP actions lock and re-read the row before deciding. SQLite remains a single-process
development/test backend. `ACCESSFORGE_MISSION_MAX_SECONDS` (default 900) caps autonomous runtime.
Recovery additionally requires `ACCESSFORGE_MISSION_RECOVERY_STALE_SECONDS` of inactivity, so a
fresh FC invocation working on an older mission is not mistaken for an abandoned execution.

```bash
cd apps/api
pytest -q
ruff check app tests
alembic upgrade head
alembic downgrade base
alembic upgrade head
```

Production should run migrations before starting `uvicorn app.main:app` and should use
`ACCESSFORGE_AUTO_CREATE_SCHEMA=false`.
