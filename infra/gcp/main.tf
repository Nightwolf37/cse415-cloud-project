terraform {
  required_version = ">= 1.10.0"

  backend "gcs" {
    bucket = "studynest-cse415-tfstate"
    prefix = "gcp/prod"
  }

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.14"
    }
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "~> 6.14"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "google" {
  project = var.gcp_project_id
  region  = var.gcp_region
}

provider "google-beta" {
  alias                 = "firebase"
  project               = var.gcp_project_id
  region                = var.gcp_region
  user_project_override = true
  billing_project       = var.gcp_project_id
}

locals {
  aws_s3_bucket_name     = "studynest-materials-${var.aws_account_id}-${var.aws_region}"
  aws_presigner_role_arn = "arn:aws:iam::${var.aws_account_id}:role/studynest-gcp-s3-presigner"
  firebase_site_id       = "${var.gcp_project_id}-web"
  hosting_url            = "https://${local.firebase_site_id}.web.app"
}

# 1. Enable required Google Cloud & Firebase APIs
resource "google_project_service" "apis" {
  for_each = toset([
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    "firestore.googleapis.com",
    "secretmanager.googleapis.com",
    "firebase.googleapis.com",
    "firebasehosting.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "serviceusage.googleapis.com",
  ])

  project            = var.gcp_project_id
  service            = each.key
  disable_on_destroy = false
}

# 2. Artifact Registry for Cloud Run container images (with cleanup policy)
resource "google_artifact_registry_repository" "api" {
  location      = var.gcp_region
  repository_id = "studynest"
  description   = "Container images for StudyNest Cloud Run API"
  format        = "DOCKER"

  cleanup_policies {
    id     = "keep-recent-images"
    action = "KEEP"
    most_recent_versions {
      keep_count = 3
    }
  }

  depends_on = [google_project_service.apis]
}

# 3. Firestore Native database (free-tier eligible in eur3)
resource "google_firestore_database" "default" {
  project                 = var.gcp_project_id
  name                    = "(default)"
  location_id             = var.firestore_location
  type                    = "FIRESTORE_NATIVE"
  delete_protection_state = "DELETE_PROTECTION_DISABLED"
  deletion_policy         = "DELETE"

  depends_on = [google_project_service.apis]
}

# 4. Shared HMAC callback secret stored in GCP Secret Manager
resource "random_password" "callback_hmac_secret" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret" "callback_hmac" {
  secret_id = "studynest-callback-hmac"

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "callback_hmac" {
  secret      = google_secret_manager_secret.callback_hmac.id
  secret_data = random_password.callback_hmac_secret.result
}

# 5. Least-privilege runtime service account for Cloud Run
resource "google_service_account" "api_runtime" {
  account_id   = "studynest-api-runtime"
  display_name = "StudyNest Cloud Run API Runtime"
}

resource "google_project_iam_member" "api_firestore_user" {
  project = var.gcp_project_id
  role    = "roles/datastore.user"
  member  = "serviceAccount:${google_service_account.api_runtime.email}"
}

resource "google_secret_manager_secret_iam_member" "api_secret_accessor" {
  project   = var.gcp_project_id
  secret_id = google_secret_manager_secret.callback_hmac.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.api_runtime.email}"
}

# 6. Cloud Run v2 API Service (scales to zero, image updated by CI/CD)
resource "google_cloud_run_v2_service" "api" {
  name                = "studynest-api"
  location            = var.gcp_region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account = google_service_account.api_runtime.email

    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }

    containers {
      image = var.initial_api_image

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      env {
        name  = "GCP_PROJECT_ID"
        value = var.gcp_project_id
      }
      env {
        name  = "GCP_REGION"
        value = var.gcp_region
      }
      env {
        name  = "AWS_REGION"
        value = var.aws_region
      }
      env {
        name  = "AWS_S3_BUCKET"
        value = local.aws_s3_bucket_name
      }
      env {
        name  = "AWS_PRESIGNER_ROLE_ARN"
        value = local.aws_presigner_role_arn
      }
      env {
        name  = "ENTRA_TENANT_ID"
        value = var.entra_tenant_id
      }
      env {
        name  = "ENTRA_API_CLIENT_ID"
        value = var.entra_api_client_id
      }
      env {
        name  = "ENTRA_REQUIRED_SCOPE"
        value = "access_as_user"
      }
      env {
        name  = "CORS_ORIGIN"
        value = local.hosting_url
      }
      env {
        name = "CALLBACK_HMAC_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.callback_hmac.secret_id
            version = "latest"
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [
      template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_project_service.apis,
    google_secret_manager_secret_version.callback_hmac,
    google_secret_manager_secret_iam_member.api_secret_accessor,
  ]
}

# Cloud Run must accept requests from Firebase Hosting and AWS Lambda;
# authentication is enforced in the application layer (Entra JWT & HMAC).
resource "google_cloud_run_v2_service_iam_member" "public_invoker" {
  project  = var.gcp_project_id
  location = google_cloud_run_v2_service.api.location
  name     = google_cloud_run_v2_service.api.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# 7. Firebase Project & Hosting Site
resource "google_firebase_project" "default" {
  provider   = google-beta.firebase
  project    = var.gcp_project_id
  depends_on = [google_project_service.apis]
}

resource "google_firebase_hosting_site" "web" {
  provider   = google-beta.firebase
  project    = var.gcp_project_id
  site_id    = local.firebase_site_id
  depends_on = [google_firebase_project.default]
}
