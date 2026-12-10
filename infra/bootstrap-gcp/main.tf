terraform {
  required_version = ">= 1.10.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.14"
    }
  }
}

provider "google" {
  project = var.gcp_project_id
  region  = var.gcp_region
}

# 1. Enable baseline APIs required for bootstrap and CI/CD
resource "google_project_service" "bootstrap_apis" {
  for_each = toset([
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "serviceusage.googleapis.com",
    "storage.googleapis.com",
  ])

  project            = var.gcp_project_id
  service            = each.key
  disable_on_destroy = false
}

# 2. Remote state GCS bucket for infra/gcp
resource "google_storage_bucket" "tfstate" {
  name                        = "${var.gcp_project_id}-tfstate"
  location                    = var.gcp_region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  versioning {
    enabled = true
  }

  depends_on = [google_project_service.bootstrap_apis]
}

# 3. Workload Identity Pool & Provider for GitHub Actions OIDC
resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github-actions-pool"
  display_name              = "GitHub Actions Pool"
  description               = "OIDC pool for ${var.github_repo}"

  depends_on = [google_project_service.bootstrap_apis]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc"
  display_name                       = "GitHub OIDC Provider"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.actor"      = "assertion.actor"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
    "attribute.event_name" = "assertion.event_name"
  }

  attribute_condition = "assertion.repository == '${var.github_repo}'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

# 4. Plan Service Account (used on pull requests for terraform plan & reading remote state)
resource "google_service_account" "github_plan" {
  account_id   = "github-terraform-plan"
  display_name = "GitHub Actions Terraform Plan"
  depends_on   = [google_project_service.bootstrap_apis]
}

resource "google_project_iam_member" "plan_viewer" {
  project = var.gcp_project_id
  role    = "roles/viewer"
  member  = "serviceAccount:${google_service_account.github_plan.email}"
}

resource "google_project_iam_member" "plan_secret_accessor" {
  project = var.gcp_project_id
  role    = "roles/secretmanager.secretAccessor"
  member  = "serviceAccount:${google_service_account.github_plan.email}"
}

resource "google_project_iam_member" "plan_service_usage_consumer" {
  project = var.gcp_project_id
  role    = "roles/serviceusage.serviceUsageConsumer"
  member  = "serviceAccount:${google_service_account.github_plan.email}"
}

# Terraform needs lockfile write access in the state bucket during plan
resource "google_storage_bucket_iam_member" "plan_tfstate_access" {
  bucket = google_storage_bucket.tfstate.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.github_plan.email}"
}

# Allow PRs and main branch workflows from this repo to impersonate the plan SA
resource "google_service_account_iam_member" "github_plan_wif" {
  service_account_id = google_service_account.github_plan.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repo}"
}

# 5. Deploy Service Account (restricted to main branch / production environment)
resource "google_service_account" "github_deploy" {
  account_id   = "github-terraform-deploy"
  display_name = "GitHub Actions Deploy"
  depends_on   = [google_project_service.bootstrap_apis]
}

locals {
  deploy_roles = toset([
    "roles/serviceusage.serviceUsageAdmin",
    "roles/serviceusage.serviceUsageConsumer",
    "roles/run.admin",
    "roles/artifactregistry.admin",
    "roles/datastore.owner",
    "roles/secretmanager.admin",
    "roles/iam.serviceAccountAdmin",
    "roles/iam.serviceAccountUser",
    "roles/resourcemanager.projectIamAdmin",
    "roles/firebase.admin",
    "roles/firebasehosting.admin",
  ])
}

resource "google_project_iam_member" "deploy_roles" {
  for_each = local.deploy_roles

  project = var.gcp_project_id
  role    = each.key
  member  = "serviceAccount:${google_service_account.github_deploy.email}"
}

resource "google_storage_bucket_iam_member" "deploy_tfstate_access" {
  bucket = google_storage_bucket.tfstate.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.github_deploy.email}"
}

# Only main branch or production environment can impersonate the deploy SA
resource "google_service_account_iam_member" "github_deploy_wif_main" {
  service_account_id = google_service_account.github_deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/subject/repo:${var.github_repo}:ref:refs/heads/main"
}

resource "google_service_account_iam_member" "github_deploy_wif_prod_env" {
  service_account_id = google_service_account.github_deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/subject/repo:${var.github_repo}:environment:production"
}
