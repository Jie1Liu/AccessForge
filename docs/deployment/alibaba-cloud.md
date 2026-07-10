# Alibaba Cloud deployment

This is a reproducible deployment path and evidence checklist. It does **not** assert that this repository has already created or paid for any Alibaba Cloud resource.

## Service map

| Workload | Alibaba Cloud service | Repository evidence |
| --- | --- | --- |
| FastAPI custom container | Function Compute 3.0 | `alicloud_fcv3_function`, port 8000, `/ready`, concurrency 1 and request-scoped execution |
| Long mission dispatch | FC asynchronous Task Mode | `alicloud_fcv3_async_invoke_config`, bounded queue age and fail-safe retry policy |
| Container images | ACR Enterprise | private namespace/repository plus `linux/amd64` build script |
| Mission/audit state | RDS PostgreSQL 16 | private vSwitch, scoped account, deletion protection and explicit backup/log retention |
| Screenshots/reports | OSS | private ACL, versioning, AES256 and object-scoped runtime role |
| Runtime logs | SLS | project/logstore and FC request/instance metrics |

The IaC is in [`infra/alibaba/terraform`](../../infra/alibaba/terraform). It uses the current FC3 Terraform resource rather than the legacy FC service/function resources. The provider is patch-constrained to `~> 1.284.0` and locked so upgrades are reviewed.

## Prerequisites

- Alibaba Cloud account with billing alerts and RAM permissions for VPC, ACR, RDS, OSS, SLS, RAM and FC.
- A same-region ACR Enterprise instance and its VPC pull domain. The instance purchase is intentionally not automated by this reusable stack.
- Terraform 1.7+, Docker Buildx and an ACR login.
- A globally unique private OSS bucket name and region-available RDS class.

## Deploy

1. Copy `terraform.tfvars.example` to ignored `terraform.tfvars`. Supply credentials through Alibaba Cloud's supported environment/profile/role mechanism. Never put access keys in HCL.
2. Export `TF_VAR_db_password` plus independent random 32+ character `TF_VAR_api_bearer_token` and `TF_VAR_artifact_bearer_token` values; use encrypted remote state. A hardened deployment retrieves runtime secrets from KMS instead of preserving them in Terraform state. This demo-only stack intentionally has no Qwen, GitHub or preview-webhook secret variables.
3. Keep `deploy_function=false`; run `terraform init`, `fmt -check`, `validate`, `plan` and a reviewed `apply`. This creates the ACR repository and data services first.
4. Log in to ACR and push an immutable image:

   ```bash
   export ACR_REGISTRY=example.registry-vpc.cn-hangzhou.aliyuncs.com
   export ACR_NAMESPACE=accessforge
   export IMAGE_TAG="$(git rev-parse HEAD)"
   scripts/alibaba-build-push.sh
   ```

   The script always builds `linux/amd64`, including on Apple silicon, and requests SBOM/provenance output.

5. Run Alembic from a controlled one-off job/container with VPC access to RDS. Do not have every FC cold start race to run migrations. Keep `ACCESSFORGE_AUTO_CREATE_SCHEMA=false` in production.
6. Set `api_image_tag` to the pushed immutable SHA and `deploy_function=true`; review/apply the second plan. FC launches the ACR custom container and expects an HTTP server on port 8000.
7. The reference trigger is `anonymous` because the Next.js server proxy does not sign FC Function-auth requests. Put the FC origin behind API Gateway/WAF, TLS, rate limits and an origin allowlist. Mission endpoints require the API bearer and artifact reads require the separate artifact bearer; `/health` and `/ready` remain intentionally unauthenticated for probes. Do not treat CORS as authentication. If `fc_http_auth_type="function"` is selected, insert a trusted gateway that signs FC requests—the stock Next proxy alone is incompatible.
8. Configure the Next server runtime with `ACCESSFORGE_ENVIRONMENT=production`, `NEXT_PUBLIC_API_URL=/api/accessforge`, `API_INTERNAL_URL`, both API/artifact bearer tokens, independent 32+ byte `ACCESSFORGE_CONSOLE_ACCESS_TOKEN` and `ACCESSFORGE_SESSION_SECRET` values, a bounded session TTL, `ACCESSFORGE_AUTH_DISABLED=false`, and `ACCESSFORGE_FC_ASYNC=true`. These credentials are server-only and must never use the `NEXT_PUBLIC_` prefix. Mission creation remains synchronous so the browser receives an ID; start/regenerate requests use FC Task Mode and return `202`, then the UI polls/streams persisted mission state.
9. Verify `/health`, `/ready`, a deterministic mission, asynchronous acceptance and deduplication, SLS ingestion, RDS persistence/backup policy and a private OSS round trip. Rotate/revoke the bootstrap secrets after validation.

## Long-running missions on FC

Terraform enables asynchronous Task Mode (`async_task=true`) and keeps `instance_concurrency=1` because each mission can run Chromium. The server proxy sends `X-Fc-Invocation-Type: Async` and a deterministic `X-Fc-Async-Task-Id` for start/regenerate calls; reusing the ID lets FC reject duplicate submissions. A `202` means the request was queued, not that repair succeeded. PostgreSQL remains authoritative and the UI must observe the mission until a terminal state.

The reference uses a 600-second maximum queue age, zero platform retries, an 840-second application mission budget and a 900-second FC timeout. Queue age is independent of mission runtime. The 60-second platform margin lets the orchestrator persist a failed or terminal state. Platform retries are disabled because a mission may approach an external-write boundary; raise them to one only after proving every invoked operation is idempotent and fail-safe.

## Reference scope

The FC stack runs `ACCESSFORGE_DEMO_MODE=true`, so the API selects deterministic model, browser, repository, preview and GitHub adapters. It does not call Model Studio, clone or modify a repository, deploy a candidate, or create a pull request. Accordingly, Terraform does not accept or inject Qwen, GitHub or preview-webhook credentials. The repository contains fail-closed real adapters, but deploying those adapters requires a different durable topology; their presence is not evidence that FC can run a real repair mission.

## OSS access

The bucket remains private. The artifact route authenticates with its dedicated bearer, reads through the FC RAM role, applies response-size/content controls and streams through the same-origin Next server proxy. The browser never receives an OSS URL, redirect or query signature. If a future internal workflow uses a short-lived signed URL, keep it entirely server-side and out of logs/model prompts.

FC uses the same-region internal OSS endpoint, so the reference streaming path does not need a browser-facing OSS domain or custom CNAME. This does not justify `public-read`.

## RDS recovery controls

Production defaults enable RDS deletion protection, daily automated data backups, PostgreSQL log backup and 14-day retention. Confirm the resulting recovery window in the RDS console and perform a restore drill; configuration is not proof that a backup is restorable. Deletion protection intentionally makes `terraform destroy` fail. For a disposable test environment, first review a plan that sets `rds_deletion_protection=false`; never copy that override into production. Some Basic Edition/class combinations do not support log backup—choose a supported production class or explicitly document the weaker recovery posture.

## Repository execution boundary

`ACCESSFORGE_REPOSITORY_TRUSTED_LOCAL=false` is mandatory in this FC reference. LocalGit and repository npm scripts execute repository-owned code and may be enabled only for one explicitly trusted, single-tenant checkout on durable compute. Target processes need a minimal scrubbed environment and must not inherit Qwen, GitHub, preview-webhook, OSS, RDS, Alibaba Cloud or API/artifact bearer credentials.

FC local filesystems and warm instances cannot retain a staged branch across start → human approval → create-PR requests. Terraform therefore refuses `deploy_function=true` with `demo_mode=false`, rejects `repository_trusted_local=true`, and includes a specific guard against the real-mode + temporary LocalGit combination. The current FC reference is a deterministic cloud demo only. Real missions require a persistent, per-mission isolated repository executor plus an authenticated preview service with durable dispatch, disposable storage and bounded network/process resources; these services are not implemented by this stack.

## Deployment evidence without fabrication

After a real deployment, copy [the evidence template](alibaba-cloud-evidence-template.md) into the release record and fill it from actual command/console output. Redact account IDs, endpoints, image digests if private, token-bearing query strings and customer data. Acceptable evidence includes:

- `terraform plan` summary and state resource addresses (not the state file);
- ACR repository plus immutable digest and platform;
- FC3 function runtime/custom container/port and a timestamped `/ready` response;
- RDS engine/network mode without password or full hostname;
- OSS ACL/encryption/versioning settings and an authenticated bounded-stream round trip with no redirect;
- SLS project/logstore with a redacted request ID;
- an explicit record that no Qwen, repository, preview or GitHub adapter was invoked by the deterministic FC demo.

## Rollback and operations

- Point FC to the previous known-good image digest/tag and verify readiness before sending traffic.
- Database changes require backward-compatible expand/migrate/contract migrations; image rollback cannot undo destructive schema changes.
- Expire preview/evidence retention according to policy. Versioning is recovery support, not a backup strategy.
- Alert on FC errors/latency, asynchronous queue age/depth and Task Mode terminal failures; a `202` is only acceptance.
- Alert on RDS connections/storage, OSS authorization failures, SLS ingestion gaps and repeated validator rollback. For this deterministic reference, any Qwen, GitHub or preview-service call is unexpected and should alert; a separate real-mode topology needs its own model cost/token and preview health controls.
- Keep production RDS deletion protection enabled and test restores on a schedule. Review `terraform destroy`; it is not an incident rollback mechanism.

## Official references

- [Alibaba Cloud Terraform provider authentication and signing](https://registry.terraform.io/providers/aliyun/alicloud/latest/docs)
- [FC3 function Terraform resource](https://registry.terraform.io/providers/aliyun/alicloud/latest/docs/resources/fcv3_function)
- [FC3 HTTP trigger Terraform resource](https://registry.terraform.io/providers/aliyun/alicloud/latest/docs/resources/fcv3_trigger)
- [FC asynchronous Task Mode](https://help.aliyun.com/en/functioncompute/fc/user-guide/asynchronous-task)
- [FC asynchronous HTTP invocation](https://help.aliyun.com/en/functioncompute/fc/http-triggers-overview)
- [FC3 async invoke Terraform resource](https://help.aliyun.com/zh/terraform/alicloud-fcv3-async-invoke-config)
- [ACR Enterprise repository Terraform resource](https://registry.terraform.io/providers/aliyun/alicloud/latest/docs/resources/cr_ee_repo)
- [RDS instance Terraform resource](https://registry.terraform.io/providers/aliyun/alicloud/latest/docs/resources/db_instance)
- [RDS backup policy Terraform resource](https://help.aliyun.com/zh/terraform/alicloud-db-backup-policy)
- [OSS bucket Terraform resource](https://registry.terraform.io/providers/aliyun/alicloud/latest/docs/resources/oss_bucket.html)
- [SLS Logstore Terraform resource](https://registry.terraform.io/providers/aliyun/alicloud/latest/docs/resources/log_store)
- [OSS endpoints and mainland China CNAME notice](https://www.alibabacloud.com/help/en/oss/user-guide/access-oss-via-bucket-domain-name)
