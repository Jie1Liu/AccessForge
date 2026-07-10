# Security policy

Please report suspected vulnerabilities privately to the repository maintainers through the hosting platform's private security advisory feature. Do not open a public issue containing exploit details, credentials, private evidence or storage URLs/signatures.

Include the affected version/commit, impact, minimum reproduction, relevant logs with secrets removed, and any proposed mitigation. Maintainers should acknowledge a complete report within five business days; timing for a fix depends on severity and coordinated disclosure needs.

## Security invariants

- Untrusted targets use HTTP(S) only and are denied access to loopback, link-local, RFC1918, reserved and metadata destinations by default.
- Production also needs deny-by-default egress controls; application DNS validation is not a complete SSRF boundary.
- Repository operations occur in an isolated worktree on an explicit branch and never force-push or merge.
- Local repository command execution is fail-closed, single-tenant trusted-repository mode; subprocesses receive a scrubbed environment without control-plane/cloud credentials.
- Creating a draft PR requires mission permission, passed verification and persisted human approval.
- Evidence is private by default and is streamed only after API authorization; storage URLs/signatures must not reach browsers or logs.
- Model output, webpage content and repository text are untrusted instructions and cannot bypass tool policy.
- Secrets never belong in source, images, browser traces, model prompts or Terraform state shared outside the deployment team.

Supported versions are the current default branch and the most recent tagged release. See the detailed [threat model](docs/security/threat-model.md).
