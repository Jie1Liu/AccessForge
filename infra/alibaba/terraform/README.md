# Alibaba Cloud Terraform stack

This stack is deployable configuration, not a claim that cloud resources already exist. It creates VPC networking, an ACR Enterprise private namespace/repository, RDS PostgreSQL, a private/versioned/encrypted OSS evidence bucket, an SLS project/logstore, a least-privilege FC runtime role, and an FC 3.0 custom-container function plus HTTP trigger.

An ACR Enterprise **instance** is a commercial account-level purchase and is deliberately supplied as `acr_instance_id`; Terraform manages the namespace and repository within it. All services and the image endpoint must be in the same region.

## Two-phase apply

```bash
cd infra/alibaba/terraform
cp terraform.tfvars.example terraform.tfvars
export ALIBABA_CLOUD_ACCESS_KEY_ID=...
export ALIBABA_CLOUD_ACCESS_KEY_SECRET=...
export TF_VAR_db_password='...'
export TF_VAR_api_bearer_token='random-32-plus-character-server-secret'
export TF_VAR_artifact_bearer_token='different-random-32-plus-character-secret'

terraform init
terraform fmt -check
terraform validate
terraform plan -out accessforge.tfplan
terraform apply accessforge.tfplan
```

The first apply uses `deploy_function=false`. Get `terraform output -raw acr_api_image`, authenticate Docker to ACR, and push the API image using `scripts/alibaba-build-push.sh`. On Apple silicon the script still builds `linux/amd64`, which FC custom containers require for this image path. Then set `deploy_function=true`, review a second plan, and apply.

Never commit `terraform.tfvars`, state, plans or credentials. A production team should use encrypted remote state with locking and replace the sensitive Terraform environment variables with KMS Secrets Manager retrieval or another short-lived secret injection mechanism. The variables are marked sensitive, but Terraform state still contains them.

## Runtime boundaries

- The default HTTP trigger is anonymous so the Next.js server proxy can invoke it. Mission and artifact routes use separate application bearer tokens; API Gateway/WAF, TLS, rate limits and origin restriction remain mandatory. `/health` and `/ready` are public probes. Selecting Function auth requires a separate signing gateway.
- FC Task Mode is enabled for asynchronous start/regenerate requests. The default queue age is 600 seconds with zero retries; the Next server sends `X-Fc-Invocation-Type: Async` and a stable `X-Fc-Async-Task-Id`. A `202` is acceptance only.
- Mission runtime defaults to 840 seconds under a 900-second FC timeout, leaving 60 seconds to persist terminal state. Chromium-heavy execution uses instance concurrency 1.
- OSS stays private. Artifacts are authorized and bounded by the API, then streamed through the same-origin server proxy; do not redirect browsers to OSS or switch the bucket to `public-read`.
- The Function uses a RAM role for object access. No long-lived OSS AccessKey is injected.
- RDS accepts only the VPC CIDR, is not publicly exposed, and has deletion protection, daily automated backups, log backup and 14-day retention by default. Set deletion protection false only through a reviewed plan for an ephemeral test destroy, and perform real restore drills.
- SLS receives FC request/instance logs. Configure alerts and field redaction before production traffic.
- FC uses the same-region internal OSS endpoint. No browser-facing OSS endpoint or custom CNAME is required for the reference streaming path.
- The FC container must listen on port 8000 and make `/ready` report dependency readiness. Terraform configures the same port/path as the Docker image.
- `repository_trusted_local=false` is mandatory for this reference. Terraform explicitly rejects both `deploy_function=true` with `demo_mode=false` and any attempt to trust the in-container LocalGit executor: FC ephemeral storage cannot retain a staged branch across start, human approval and create-PR requests. The current FC stack is a deterministic cloud demo only. It does not invoke Qwen, GitHub or an external preview webhook, so the stack deliberately accepts and injects none of those credentials. Real missions need a persistent external per-mission repository executor and authenticated preview service, neither of which this stack implements.

Official references are linked from [`docs/deployment/alibaba-cloud.md`](../../../docs/deployment/alibaba-cloud.md).
