# AccessForge architecture

## Design goals

AccessForge separates observation, reasoning, mutation and approval. A model may propose actions, but deterministic policy code controls target URLs, tool budgets, repository scope, verification and external writes. “Patch applied” is never a success condition; success means the original journey passes the verification contract without an unacceptable regression.

```mermaid
flowchart TB
  subgraph Client["Developer trust boundary"]
    UI["Next.js control center"]
  end

  subgraph Control["Control plane"]
    API["FastAPI API + SSE"]
    SM["Persistent mission state machine"]
    POL["Permission / budget / idempotency policy"]
    APPR["Human approval gate"]
  end

  subgraph Models["Model boundary — untrusted output"]
    PLAN["Qwen planner / repair"]
    VISION["Qwen visual analysis"]
  end

  subgraph Tools["Isolated tool boundary"]
    BROWSER["Chromium + Playwright + axe"]
    REPO["Ephemeral Git worktree"]
    TEST["Lint / type / unit / journey tests"]
    PREVIEW["Isolated preview"]
    GH["GitHub draft PR adapter"]
  end

  subgraph Data["Private data plane"]
    DB[("PostgreSQL")]
    OBJ[("Object evidence")]
    LOG["Append-oriented audit log"]
  end

  UI --> API --> SM
  SM <--> DB
  SM --> POL
  POL --> PLAN
  POL --> VISION
  PLAN -->|"proposals only"| POL
  VISION -->|"findings only"| POL
  POL --> BROWSER
  POL --> REPO
  REPO --> TEST --> PREVIEW --> BROWSER
  BROWSER --> OBJ
  POL --> LOG
  SM --> APPR
  APPR -->|"persisted approval + verified"| GH
  APPR -->|"reject / regenerate"| SM
```

## Mission state machine

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> planning: start
  planning --> exploring
  exploring --> detecting
  detecting --> diagnosing
  diagnosing --> patching
  patching --> deploying: code checks pass
  deploying --> verifying: preview ready
  verifying --> patching: validator rejects / rollback
  verifying --> awaiting_approval: all four layers pass
  awaiting_approval --> patching: regenerate
  awaiting_approval --> cancelled: human rejects
  awaiting_approval --> completed: approve when PR permission is absent
  awaiting_approval --> awaiting_approval: persist approval when PR is allowed
  awaiting_approval --> creating_pr: separate create-PR call after approval
  creating_pr --> completed: draft PR created
  creating_pr --> failed: external write fails safely
  planning --> failed
  exploring --> failed
  detecting --> failed
  diagnosing --> failed
  patching --> failed
  deploying --> failed
  verifying --> failed
```

All mutating transitions are persisted. Mission creation and regeneration accept idempotency keys; repeated approval/start/create-PR calls are state-idempotent. Interrupted external-write stages do not blindly retry an unknown side effect.

## Verification contract

| Layer | Required evidence | Reject examples |
| --- | --- | --- |
| Code | build, lint, type check, unit tests, bounded diff | compile failure, unrelated file churn |
| Accessibility | targeted axe/manual assertions, semantics, focus trace | label still missing, focus indicator removed |
| Task | replay the original persona and success condition | keyboard user cannot finish checkout |
| Visual | stable viewport, geometry/screenshot comparison, responsive smoke | overlap, clipped content, unexpected movement |

The evidence pack links issue, impact, interaction trace, DOM selector, source location, patch, before/after artifacts and layer decisions. An artifact hash should be persisted alongside object metadata in production.

## Component responsibilities

- **Web:** render mission inputs, live events, evidence, diff and approval. It must not hold cloud or GitHub credentials.
- **API:** authorize requests, validate URLs/repositories, persist transitions, enforce budgets and approval, dispatch adapters and issue short-lived evidence links.
- **Model adapter:** send bounded/minimized evidence and parse structured proposals. Model text never invokes a tool directly.
- **Browser adapter/scanner:** run in an isolated container with public-only egress by default; cap redirects, time, pages, DOM and artifacts.
- **Repository adapter:** allowlisted HTTPS repository, temporary worktree/branch, patch path confinement and no force-push/merge. The bundled LocalGit path is fail-closed and only for an explicitly trusted, single-tenant repository because repository-owned checks execute code.
- **Preview adapter:** call an allowlisted HTTPS service with a dedicated server-side bearer token, deploy an immutable candidate, return a scoped URL, expire/rollback it, and prevent access to production or repository secrets.
- **Storage:** PostgreSQL is authoritative state; OSS contains private evidence; SLS receives redacted operational/audit events.

## Deployment mapping

The local topology uses Docker Compose, PostgreSQL and MinIO. The cloud reference maps API compute to Alibaba Cloud Function Compute 3.0, images to ACR Enterprise, state to RDS PostgreSQL, evidence to private OSS and logs to SLS. See [the deploy guide](../deployment/alibaba-cloud.md).

Function Compute is request-scoped and its container filesystem cannot preserve a staged branch across start, human approval and create-PR requests. The Terraform reference therefore permits deterministic demo mode only; it does not implement real cloud repository repair and injects no Qwen, GitHub or preview credential. Real missions require a persistent dispatcher plus a disposable, per-mission repository worker and an authenticated preview service with their own filesystem, CPU/memory/PID/network limits and a scrubbed environment. Repository build/test commands must never inherit model, GitHub, preview-webhook, OSS, database, Alibaba Cloud or API bearer credentials.
