output "acr_api_image" {
  description = "Image reference that must be pushed before deploy_function=true."
  value       = local.api_image
}

output "rds_connection_host" {
  description = "RDS hostname; credentials are intentionally not output."
  value       = alicloud_db_instance.postgres.connection_string
}

output "oss_evidence_bucket" {
  description = "Private evidence bucket. Serve artifacts through the authenticated API/server proxy as bounded streams; do not expose OSS URLs to browsers."
  value       = alicloud_oss_bucket.evidence.bucket
}

output "sls_project" {
  value = alicloud_log_project.accessforge.project_name
}

output "sls_logstore" {
  value = alicloud_log_store.api.logstore_name
}

output "fc_function_name" {
  value = var.deploy_function ? alicloud_fcv3_function.api[0].function_name : null
}

output "fc_http_url" {
  description = "Created only when deploy_function=true. Do not treat an anonymous URL as an authorization boundary."
  value       = var.deploy_function ? alicloud_fcv3_trigger.http[0].http_trigger[0].url_internet : null
}
