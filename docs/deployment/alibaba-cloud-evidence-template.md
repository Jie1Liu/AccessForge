# Alibaba Cloud deployment evidence — template

> Status: **not deployed / not verified**. Replace this heading only after collecting evidence from a real environment. Never invent resource IDs, screenshots, dates, benchmark scores or service health.

- Release commit:
- Evidence collection timestamp (UTC):
- Operator/reviewer (team identity, not personal credential):
- Region:
- Terraform version/provider lock digest:
- Reviewed plan summary:

| Control | Redacted evidence | Reviewer result |
| --- | --- | --- |
| ACR private repo and immutable `linux/amd64` digest | Pending | Pending |
| FC3 custom container, CAPort 8000, concurrency 1, `/ready` healthy | Pending | Pending |
| FC Task Mode enabled; stable task ID dedup and `202` acceptance observed | Pending | Pending |
| RDS PostgreSQL private/VPC only, migration revision | Pending | Pending |
| RDS deletion protection, backup/log policy and restore drill | Pending | Pending |
| OSS private ACL/versioning/SSE and authenticated bounded-stream test (no redirect) | Pending | Pending |
| FC runtime role limited to evidence bucket | Pending | Pending |
| SLS receives redacted FC request/instance logs | Pending | Pending |
| Deterministic adapters selected; no Qwen, GitHub or preview credentials/calls | Pending | Pending |
| Same-origin server proxy, separate API/artifact auth and WAF/rate limits | Pending | Pending |
| Local repository trust disabled; real-mode Terraform plan rejected | Pending | Pending |
| Rollback to previous image tested | Pending | Pending |

Do not attach Terraform state, passwords, API keys, GitHub or preview tokens, storage URLs/signatures, raw prompts, repository secrets or user evidence. Store the completed record in the organization's access-controlled release system, not necessarily in the public repository.
