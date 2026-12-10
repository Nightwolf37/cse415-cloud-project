output "tfstate_bucket" {
  description = "GCS bucket storing Terraform remote state for infra/gcp"
  value       = google_storage_bucket.tfstate.name
}

output "workload_identity_provider" {
  description = "Full resource name of the Workload Identity Pool Provider for GitHub Actions"
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "github_plan_service_account" {
  description = "Service account email for GitHub Actions PR terraform plan"
  value       = google_service_account.github_plan.email
}

output "github_deploy_service_account" {
  description = "Service account email for GitHub Actions main branch deploys"
  value       = google_service_account.github_deploy.email
}
