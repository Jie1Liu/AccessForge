variable "region" {
  description = "Alibaba Cloud region shared by FC, ACR, RDS, OSS and SLS."
  type        = string
  default     = "cn-hangzhou"
}

variable "environment" {
  description = "Short environment label used in resource names and tags."
  type        = string
  default     = "prod"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,10}$", var.environment))
    error_message = "environment must be 2-11 lowercase letters, numbers or hyphens."
  }
}

variable "vpc_cidr" {
  description = "Private address range for FC and RDS."
  type        = string
  default     = "10.42.0.0/16"
}

variable "vswitch_cidr" {
  description = "FC/RDS vSwitch range inside vpc_cidr."
  type        = string
  default     = "10.42.1.0/24"
}

variable "acr_instance_id" {
  description = "Existing same-region ACR Enterprise instance ID. ACR instance purchase is intentionally kept out of this reusable stack."
  type        = string
}

variable "acr_registry_domain" {
  description = "Existing ACR Enterprise pull domain without scheme, preferably its same-region VPC endpoint."
  type        = string
}

variable "acr_namespace" {
  description = "Private ACR namespace managed by this stack."
  type        = string
  default     = "accessforge"
}

variable "api_image_tag" {
  description = "Immutable API image tag, normally the Git commit SHA (never use latest in production)."
  type        = string
  default     = "bootstrap"
}

variable "deploy_function" {
  description = "Create FC3 function and HTTP trigger after the referenced image has been pushed to ACR."
  type        = bool
  default     = false
}

variable "fc_http_auth_type" {
  description = "FC HTTP trigger authentication. The default supports the Next server proxy; application bearer auth plus API Gateway/WAF are mandatory."
  type        = string
  default     = "anonymous"

  validation {
    condition     = contains(["anonymous", "function"], var.fc_http_auth_type)
    error_message = "fc_http_auth_type must be anonymous or function."
  }
}

variable "fc_timeout_seconds" {
  description = "FC hard request timeout. Keep at least 60 seconds above mission_max_seconds for terminal-state persistence."
  type        = number
  default     = 900

  validation {
    condition     = var.fc_timeout_seconds >= 60 && var.fc_timeout_seconds <= 86400
    error_message = "fc_timeout_seconds must be between 60 and 86400."
  }
}

variable "fc_async_max_event_age_seconds" {
  description = "Maximum time an asynchronous FC request may wait in the queue before it is discarded; separate from mission runtime."
  type        = number
  default     = 600

  validation {
    condition     = var.fc_async_max_event_age_seconds >= 1 && var.fc_async_max_event_age_seconds <= 2592000
    error_message = "fc_async_max_event_age_seconds must be between 1 and 2592000."
  }
}

variable "fc_async_retry_attempts" {
  description = "FC platform retries for failed async invocations. Restricted to 0 or 1 because missions may reach external write boundaries."
  type        = number
  default     = 0

  validation {
    condition     = contains([0, 1], var.fc_async_retry_attempts)
    error_message = "fc_async_retry_attempts must be 0 or 1."
  }
}

variable "oss_bucket_name" {
  description = "Globally unique OSS bucket. Leave empty to derive a random private name."
  type        = string
  default     = ""
}

variable "sls_retention_days" {
  description = "SLS application log retention."
  type        = number
  default     = 30

  validation {
    condition     = var.sls_retention_days >= 7 && var.sls_retention_days <= 3650
    error_message = "sls_retention_days must be between 7 and 3650."
  }
}

variable "rds_instance_type" {
  description = "Region-available RDS PostgreSQL class. Confirm availability before apply."
  type        = string
  default     = "pg.n2.small.1"
}

variable "rds_storage_gb" {
  description = "RDS storage in GiB."
  type        = number
  default     = 20
}

variable "rds_deletion_protection" {
  description = "Protect the RDS instance from deletion. Keep true in production; explicitly disable before destroying an ephemeral test stack."
  type        = bool
  default     = true
}

variable "rds_backup_retention_days" {
  description = "Retention for automated RDS data and PostgreSQL log backups."
  type        = number
  default     = 14

  validation {
    condition     = var.rds_backup_retention_days >= 7 && var.rds_backup_retention_days <= 730
    error_message = "rds_backup_retention_days must be between 7 and 730."
  }
}

variable "rds_backup_period" {
  description = "UTC weekdays on which RDS creates automated data backups."
  type        = set(string)
  default     = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

  validation {
    condition = length(var.rds_backup_period) >= 2 && alltrue([
      for day in var.rds_backup_period : contains(
        ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
        day,
      )
    ])
    error_message = "rds_backup_period must contain at least two valid weekday names."
  }
}

variable "rds_backup_window_utc" {
  description = "One-hour UTC RDS backup window in HH:mmZ-HH:mmZ format."
  type        = string
  default     = "02:00Z-03:00Z"
}

variable "rds_enable_log_backup" {
  description = "Enable PostgreSQL log backup for point-in-time recovery. Set false only for an RDS edition that does not support it."
  type        = bool
  default     = true
}

variable "db_name" {
  type    = string
  default = "accessforge"
}

variable "db_username" {
  type    = string
  default = "accessforge"
}

variable "db_password" {
  description = "RDS application password. Supply through TF_VAR_db_password or a secure CI secret; it is sensitive but still stored in Terraform state."
  type        = string
  sensitive   = true
}

variable "cors_origins" {
  description = "Exact browser origins allowed by the API. Wildcards are not recommended."
  type        = list(string)
  default     = []
}

variable "artifact_bearer_token" {
  description = "High-entropy bearer token protecting direct artifact API reads. Supply through TF_VAR_artifact_bearer_token; never log or expose it to the browser."
  type        = string
  sensitive   = true
  default     = ""
}

variable "api_bearer_token" {
  description = "High-entropy bearer token protecting mission reads and mutations. Supply through TF_VAR_api_bearer_token; expose it only to trusted server runtimes."
  type        = string
  sensitive   = true
  default     = ""
}

variable "mission_max_seconds" {
  description = "Application mission budget. FC must retain at least 60 seconds beyond this budget to persist terminal state."
  type        = number
  default     = 840

  validation {
    condition     = var.mission_max_seconds >= 30 && var.mission_max_seconds <= 3600
    error_message = "mission_max_seconds must be between 30 and 3600."
  }
}

variable "repository_trusted_local" {
  description = "Safety assertion for the in-container LocalGit executor. Must remain false when deploying this demo-only FC reference; real execution requires durable isolated workers outside FC."
  type        = bool
  default     = false
}

variable "demo_mode" {
  description = "Use deterministic adapters instead of external writes. The current FC reference requires true until a persistent external repository executor and preview service are implemented."
  type        = bool
  default     = true
}
