variable "gcp_project_id" {
  description = "Google Cloud Project ID"
  type        = string
  default     = "studynest-cse415"
}

variable "gcp_region" {
  description = "Google Cloud region for Cloud Run and Artifact Registry"
  type        = string
  default     = "europe-west3"
}

variable "firestore_location" {
  description = "Firestore location (eur3 = Europe multi-region, free-tier eligible)"
  type        = string
  default     = "eur3"
}

variable "aws_account_id" {
  description = "AWS Account ID used to compute deterministic S3 bucket and presigner role ARN"
  type        = string
  default     = "711419313796"
}

variable "aws_region" {
  description = "AWS region hosting the S3 bucket and Lambda verifier"
  type        = string
  default     = "eu-north-1"
}

variable "entra_tenant_id" {
  description = "Microsoft Entra ID Tenant ID (public identifier)"
  type        = string
  default     = "708fd725-93c6-4bc6-ad90-362a82d926fa"
}

variable "entra_api_client_id" {
  description = "Microsoft Entra ID API App Registration Client ID (public identifier)"
  type        = string
  default     = "198dd5c5-a54d-47f9-8ce0-00b55d35f977"
}

variable "initial_api_image" {
  description = "Placeholder container image used only on initial Terraform creation; CI deploys real images"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}
