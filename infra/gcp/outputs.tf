output "api_url" {
  description = "Direct HTTPS URL of the Cloud Run API service"
  value       = google_cloud_run_v2_service.api.uri
}

output "hosting_url" {
  description = "Public URL of the Firebase Hosting site"
  value       = google_firebase_hosting_site.web.default_url
}

output "artifact_registry_repo" {
  description = "Docker image repository prefix in Artifact Registry"
  value       = "${var.gcp_region}-docker.pkg.dev/${var.gcp_project_id}/${google_artifact_registry_repository.api.repository_id}"
}

output "api_service_account_email" {
  description = "Email of the Cloud Run runtime service account"
  value       = google_service_account.api_runtime.email
}

output "api_service_account_unique_id" {
  description = "Numeric OAuth2/OIDC unique ID of the Cloud Run runtime service account (trusted by AWS IAM)"
  value       = google_service_account.api_runtime.unique_id
}

output "callback_secret" {
  description = "Shared HMAC secret consumed by infra/aws remote state to sync AWS Secrets Manager"
  value       = random_password.callback_hmac_secret.result
  sensitive   = true
}
