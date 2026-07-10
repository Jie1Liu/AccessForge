# Threat model

Last reviewed: 2026-07-09. Scope: the first-party web/API, scanner, browser/repository adapters, benchmark and reference Alibaba Cloud deployment.

## Assets and trust boundaries

High-value assets are GitHub and Model Studio credentials, source code, draft branches, mission approvals, database records, screenshots/DOM/video, signed evidence URLs, cloud roles and Terraform state. Untrusted inputs include every target website response, repository file, issue/PR text, model output, user-provided URL and uploaded evidence.

```mermaid
flowchart LR
  USER["Authenticated developer"] --> API["Control plane"]
  WEB["Untrusted website"] --> SANDBOX["Browser sandbox"]
  REPO["Untrusted repository content"] --> WORKTREE["Isolated worktree"]
  MODEL["Untrusted model output"] --> POLICY["Deterministic tool policy"]
  SANDBOX --> POLICY
  WORKTREE --> POLICY
  POLICY --> APPROVAL{"Verification + human approval"}
  APPROVAL -->|"narrow draft-PR capability"| GITHUB["GitHub"]
  API --> DB[("Private state")]
  API --> OSS[("Private evidence")]
```

## Threats, controls and residual risk

| Threat | Primary controls | Residual risk / production requirement |
| --- | --- | --- |
| SSRF and cloud metadata access | HTTP(S) only; no URL credentials; block loopback, link-local, RFC1918, reserved, `.local` and mixed DNS answers; recheck every request and redirect; cap redirects | DNS TOCTOU and browser/network bugs remain. Enforce deny-by-default egress proxy/firewall and explicitly allow public 80/443 plus required APIs. |
| DNS rebinding | Resolve before navigation and on each routed request; reject any non-public answer | Application checks cannot pin every browser DNS lookup. Network policy must block private/metadata CIDRs independently. |
| Prompt injection from page/repo | Treat content/model output as data; typed tool allowlist; no shell supplied by model; budgets and state guards | Novel injection can influence proposed patches. Human diff review and isolated tests remain mandatory. |
| Malicious browser payload | Fresh context, blocked service workers/downloads/popups, time/DOM/page-height/artifact limits | Chromium exploits and decompression bombs require patched browser, non-root container, seccomp, CPU/memory/PID limits and disposable workers. |
| Path traversal / artifact overwrite | Server-generated scan IDs; artifact-root confinement; restrictive file modes | Symlink races require a dedicated, non-shared artifact volume and OS/container isolation. |
| Repository escape, build-script execution or destructive Git | HTTPS allowlist, explicit trusted-local gate, isolated worktree/branch, minimal patch, scrubbed subprocess environment, no force push, no merge API | LocalGit is single-tenant trusted-repository mode, not an untrusted multi-tenant sandbox. Use disposable external workers for arbitrary repositories. A compromised GitHub credential can still affect allowed repositories; prefer a short-lived, minimally scoped GitHub App token. |
| Unauthorized PR | Mission must opt in; four verification layers pass; human approval is persisted; PR is draft | Account takeover can approve. Add organization SSO/MFA, reviewer separation and audit alerts. |
| Secret disclosure | `.env`/state ignored; no credentials in browser/UI; independent preview/API/artifact credentials; RAM role for OSS; log redaction; private objects | Real-runtime secrets can enter deployment configuration and the preview token is a bearer capability. Use encrypted secret delivery, rotate it, and scan logs/artifacts for tokens. The demo-only FC Terraform stack deliberately does not accept model, GitHub or preview credentials. |
| Evidence data leakage | Private OSS ACL, separate server-side API/artifact bearer tokens, bounded authenticated streaming through the same-origin proxy, no storage redirect, DOM summaries with no form values, redacted axe attributes | Screenshots and visible text may still contain PII. Bearer tokens grant access until rotation; keep them out of browsers, logs, referrers and model prompts, define retention, and support revocation. |
| Unauthorized console access or CSRF | Fail-closed console login, independent HMAC session secret, bounded session lifetime, HttpOnly/SameSite cookies, CSRF checks and same-origin mutation checks | A stolen operator token or active session remains powerful. Use TLS, secret rotation, rate limiting, SSO/MFA and reviewer separation before multi-user production use. Auth bypass is rejected in the declared production environment. |
| Cross-tenant access | Opaque IDs and server-side authorization (required in production) | The demo is not a multi-tenant authorization reference. Add tenant keys/row policies and object prefixes before SaaS use. |
| Resource/cost exhaustion | Mission timeout, browser/page/focus limits, model/tool budgets, rate limits (deployment responsibility) | Distributed abuse needs API Gateway/WAF quotas, account budgets and alerts. |
| Supply-chain compromise | Lockfiles, pinned container bases where possible, CI lint/tests, SBOM/provenance in build script | Tags can move and dependencies can be compromised. Verify digests/signatures, scan images and use update policy. |
| Visual-validator false result | Fixed viewport, geometry plus screenshot evidence, original task replay, human review | Pixel/model checks can miss semantic regressions and produce false positives. Test multiple viewports and assistive technologies. |

## Non-negotiable policies

1. Production never enables private-network scanning for user-controlled URLs.
2. Tool execution does not inherit broad cloud or developer credentials.
3. A model cannot approve its own patch, widen repository scope or invoke merge.
4. Verification failure rolls back the candidate before replanning.
5. External writes are explicit, idempotent where possible, audited and human-approved.
6. Evidence is minimized, private, retained for a defined period and deletable under the operator's data policy.
7. Console access and session secrets are independent, server-only and never placed in `NEXT_PUBLIC_` variables.

## Security test cases

- Reject `file:`, `data:`, `javascript:`, credentials in URLs and malformed URLs.
- Reject IPv4/IPv6 loopback, link-local, private, carrier-grade NAT, mapped IPv4 and mixed public/private DNS responses.
- Abort redirect chains and requests that change to a private resolution.
- Reject `../` and absolute artifact paths outside the configured root.
- Verify create-PR before approval and after failed verification returns a conflict/authorization error.
- Verify the API exposes no merge operation and repository adapter refuses force push.
- Verify logs redact Authorization, API keys, presigned query signatures and repository credentials.
- Verify repository-owned checks receive no Qwen, GitHub, preview-webhook, OSS, database, Alibaba Cloud or control-plane bearer variables.

Run the relevant automated tests with `pnpm --filter @accessforge/scanner test` and `pnpm check:api`. Production penetration testing and cloud configuration review remain out of scope for repository CI.
