data "alicloud_account" "current" {}

data "alicloud_zones" "available" {
  available_resource_creation = "VSwitch"
}

resource "random_id" "suffix" {
  byte_length = 4
}

locals {
  name_prefix     = "accessforge-${var.environment}"
  evidence_bucket = var.oss_bucket_name != "" ? var.oss_bucket_name : "${local.name_prefix}-${random_id.suffix.hex}"
  sls_project     = "${local.name_prefix}-${random_id.suffix.hex}"
  api_repository  = "api"
  api_image       = "${var.acr_registry_domain}/${var.acr_namespace}/${local.api_repository}:${var.api_image_tag}"
  database_url    = "postgresql+asyncpg://${var.db_username}:${urlencode(var.db_password)}@${alicloud_db_instance.postgres.connection_string}:5432/${var.db_name}"
  common_tags = {
    Project     = "AccessForge"
    Environment = var.environment
    ManagedBy   = "Terraform"
  }
}

resource "alicloud_vpc" "main" {
  vpc_name   = local.name_prefix
  cidr_block = var.vpc_cidr
  tags       = local.common_tags
}

resource "alicloud_vswitch" "main" {
  vpc_id       = alicloud_vpc.main.id
  zone_id      = data.alicloud_zones.available.zones[0].id
  cidr_block   = var.vswitch_cidr
  vswitch_name = "${local.name_prefix}-main"
  tags         = local.common_tags
}

resource "alicloud_security_group" "fc" {
  vpc_id              = alicloud_vpc.main.id
  security_group_name = "${local.name_prefix}-fc"
  description         = "AccessForge FC3 egress and RDS attachment; no public ingress rules"
  tags                = local.common_tags
}

# ACR Enterprise is an account-level commercial purchase. This stack manages the
# private namespace/repository inside an existing same-region instance.
resource "alicloud_cr_ee_namespace" "accessforge" {
  instance_id        = var.acr_instance_id
  name               = var.acr_namespace
  auto_create        = false
  default_visibility = "PRIVATE"
}

resource "alicloud_cr_ee_repo" "api" {
  instance_id = var.acr_instance_id
  namespace   = alicloud_cr_ee_namespace.accessforge.name
  name        = local.api_repository
  repo_type   = "PRIVATE"
  summary     = "AccessForge API image"
  detail      = "Immutable custom-container images used by Function Compute 3.0."
}

resource "alicloud_db_instance" "postgres" {
  engine                   = "PostgreSQL"
  engine_version           = "16.0"
  instance_type            = var.rds_instance_type
  instance_storage         = var.rds_storage_gb
  instance_charge_type     = "Postpaid"
  instance_name            = "${local.name_prefix}-postgres"
  vswitch_id               = alicloud_vswitch.main.id
  security_ips             = [var.vpc_cidr]
  connection_string_prefix = "af-${var.environment}-${random_id.suffix.hex}"
  port                     = "5432"
  deletion_protection      = var.rds_deletion_protection
  tags                     = local.common_tags
}

resource "alicloud_db_backup_policy" "postgres" {
  instance_id                 = alicloud_db_instance.postgres.id
  preferred_backup_period     = var.rds_backup_period
  preferred_backup_time       = var.rds_backup_window_utc
  backup_retention_period     = var.rds_backup_retention_days
  enable_backup_log           = var.rds_enable_log_backup
  log_backup_retention_period = var.rds_enable_log_backup ? var.rds_backup_retention_days : null
}

resource "alicloud_db_database" "accessforge" {
  instance_id    = alicloud_db_instance.postgres.id
  data_base_name = var.db_name
  character_set  = "UTF8"
  description    = "AccessForge mission and approval records"
}

resource "alicloud_rds_account" "accessforge" {
  db_instance_id      = alicloud_db_instance.postgres.id
  account_name        = var.db_username
  account_password    = var.db_password
  account_type        = "Normal"
  account_description = "AccessForge application account"
}

resource "alicloud_db_account_privilege" "accessforge" {
  instance_id  = alicloud_db_instance.postgres.id
  account_name = alicloud_rds_account.accessforge.account_name
  privilege    = "DBOwner"
  db_names     = [alicloud_db_database.accessforge.data_base_name]
}

resource "alicloud_oss_bucket" "evidence" {
  bucket          = local.evidence_bucket
  storage_class   = "Standard"
  redundancy_type = "LRS"
  tags            = local.common_tags

  versioning {
    status = "Enabled"
  }

  server_side_encryption_rule {
    sse_algorithm = "AES256"
  }
}

resource "alicloud_oss_bucket_acl" "evidence" {
  bucket = alicloud_oss_bucket.evidence.bucket
  acl    = "private"
}

resource "alicloud_log_project" "accessforge" {
  project_name = local.sls_project
  description  = "AccessForge Function Compute application logs"
  tags         = local.common_tags
}

resource "alicloud_log_store" "api" {
  project_name          = alicloud_log_project.accessforge.project_name
  logstore_name         = "api"
  retention_period      = var.sls_retention_days
  shard_count           = 2
  auto_split            = true
  max_split_shard_count = 8
  append_meta           = true
}

resource "alicloud_ram_role" "fc" {
  role_name   = "${local.name_prefix}-fc-role"
  description = "Function Compute runtime identity for private AccessForge evidence"
  force       = true
  assume_role_policy_document = jsonencode({
    Version = "1"
    Statement = [{
      Effect = "Allow"
      Action = "sts:AssumeRole"
      Principal = {
        Service = ["fc.aliyuncs.com"]
      }
    }]
  })
}

resource "alicloud_ram_policy" "fc_evidence" {
  policy_name = "${local.name_prefix}-fc-evidence"
  description = "Object-scoped OSS access for AccessForge evidence"
  force       = true
  policy_document = jsonencode({
    Version = "1"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["oss:ListObjects", "oss:GetBucketInfo"]
        Resource = ["acs:oss:*:${data.alicloud_account.current.id}:${alicloud_oss_bucket.evidence.bucket}"]
      },
      {
        Effect = "Allow"
        Action = [
          "oss:GetObject",
          "oss:PutObject",
          "oss:AbortMultipartUpload",
          "oss:ListParts"
        ]
        Resource = ["acs:oss:*:${data.alicloud_account.current.id}:${alicloud_oss_bucket.evidence.bucket}/*"]
      }
    ]
  })
}

resource "alicloud_ram_role_policy_attachment" "fc_evidence" {
  role_name   = alicloud_ram_role.fc.role_name
  policy_name = alicloud_ram_policy.fc_evidence.policy_name
  policy_type = "Custom"
}

resource "alicloud_fcv3_function" "api" {
  count = var.deploy_function ? 1 : 0

  function_name        = "${local.name_prefix}-api"
  description          = "AccessForge orchestration API on an ACR custom container"
  runtime              = "custom-container"
  handler              = "app.main:app"
  cpu                  = 1
  memory_size          = 2048
  disk_size            = 512
  timeout              = var.fc_timeout_seconds
  instance_concurrency = 1
  internet_access      = true
  role                 = alicloud_ram_role.fc.arn
  tags                 = local.common_tags

  custom_container_config {
    image = local.api_image
    port  = 8000

    health_check_config {
      http_get_url          = "/ready"
      initial_delay_seconds = 5
      period_seconds        = 10
      success_threshold     = 1
      timeout_seconds       = 3
      failure_threshold     = 3
    }
  }

  vpc_config {
    vpc_id            = alicloud_vpc.main.id
    vswitch_ids       = [alicloud_vswitch.main.id]
    security_group_id = alicloud_security_group.fc.id
  }

  log_config {
    project                 = alicloud_log_project.accessforge.project_name
    logstore                = alicloud_log_store.api.logstore_name
    log_begin_rule          = "None"
    enable_request_metrics  = true
    enable_instance_metrics = true
  }

  environment_variables = {
    ACCESSFORGE_ENVIRONMENT              = "production"
    ACCESSFORGE_LOG_LEVEL                = "INFO"
    ACCESSFORGE_DATABASE_URL             = local.database_url
    ACCESSFORGE_AUTO_CREATE_SCHEMA       = "false"
    ACCESSFORGE_CORS_ORIGINS             = jsonencode(var.cors_origins)
    ACCESSFORGE_DEMO_MODE                = tostring(var.demo_mode)
    ACCESSFORGE_EXECUTION_MODE           = "request"
    ACCESSFORGE_MISSION_MAX_SECONDS      = tostring(var.mission_max_seconds)
    ACCESSFORGE_SCANNER_COMMAND          = jsonencode(["node", "/opt/accessforge-scanner/dist/cli.js"])
    ACCESSFORGE_REPOSITORY_EXECUTOR      = "local"
    ACCESSFORGE_REPOSITORY_TRUSTED_LOCAL = tostring(var.repository_trusted_local)
    ACCESSFORGE_ALLOW_PRIVATE_NETWORKS   = "false"
    ACCESSFORGE_ARTIFACT_BACKEND         = "s3"
    ACCESSFORGE_S3_ADDRESSING_STYLE      = "virtual"
    S3_ENDPOINT_URL                      = "https://oss-${var.region}-internal.aliyuncs.com"
    S3_REGION                            = var.region
    S3_BUCKET                            = alicloud_oss_bucket.evidence.bucket
    ACCESSFORGE_API_BEARER_TOKEN         = var.api_bearer_token
    ACCESSFORGE_ARTIFACT_BEARER_TOKEN    = var.artifact_bearer_token
  }

  lifecycle {
    precondition {
      condition     = length(var.artifact_bearer_token) >= 32
      error_message = "artifact_bearer_token must be at least 32 characters when deploy_function=true."
    }
    precondition {
      condition     = length(var.api_bearer_token) >= 32
      error_message = "api_bearer_token must be at least 32 characters when deploy_function=true."
    }
    precondition {
      condition     = var.fc_timeout_seconds >= var.mission_max_seconds + 60
      error_message = "fc_timeout_seconds must be at least mission_max_seconds + 60 so terminal state can be persisted."
    }
    precondition {
      condition     = var.demo_mode
      error_message = "The FC reference currently supports demo_mode=true only. Real missions require a persistent external repository executor and preview service; FC ephemeral storage cannot retain a staged branch across human approval."
    }
    precondition {
      condition     = !(var.demo_mode == false && var.repository_trusted_local)
      error_message = "FC must not run a real mission with the trusted LocalGit executor. Its temporary filesystem cannot preserve the staged branch across requests; use durable isolated repository and preview services outside this reference stack."
    }
    precondition {
      condition     = !var.repository_trusted_local
      error_message = "repository_trusted_local must remain false for the demo-only FC reference. The configured local executor is fail-closed and is not used by deterministic demo adapters."
    }
  }

  depends_on = [
    alicloud_cr_ee_repo.api,
    alicloud_db_account_privilege.accessforge,
    alicloud_oss_bucket_acl.evidence,
    alicloud_ram_role_policy_attachment.fc_evidence,
  ]
}

resource "alicloud_fcv3_async_invoke_config" "api" {
  count = var.deploy_function ? 1 : 0

  function_name                  = alicloud_fcv3_function.api[0].function_name
  qualifier                      = "LATEST"
  async_task                     = true
  max_async_event_age_in_seconds = var.fc_async_max_event_age_seconds
  max_async_retry_attempts       = var.fc_async_retry_attempts
}

resource "alicloud_fcv3_trigger" "http" {
  count = var.deploy_function ? 1 : 0

  trigger_name  = "http"
  description   = "AccessForge API HTTP entrypoint"
  trigger_type  = "http"
  function_name = alicloud_fcv3_function.api[0].function_name
  qualifier     = "LATEST"
  trigger_config = jsonencode({
    authType = var.fc_http_auth_type
    methods  = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
  })
}
