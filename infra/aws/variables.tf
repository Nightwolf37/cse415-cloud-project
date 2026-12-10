variable "aws_account_id" {
  description = "AWS Account ID"
  type        = string
  default     = "711419313796"
}

variable "aws_region" {
  description = "AWS region (Stockholm)"
  type        = string
  default     = "eu-north-1"
}

variable "gcp_project_id" {
  description = "GCP Project ID (used to locate GCP remote state bucket and CORS origins)"
  type        = string
  default     = "studynest-cse415"
}
