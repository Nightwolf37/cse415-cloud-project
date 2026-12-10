variable "aws_account_id" {
  description = "AWS Account ID"
  type        = string
  default     = "711419313796"
}

variable "aws_region" {
  description = "AWS region for state bucket and project resources"
  type        = string
  default     = "eu-north-1"
}

variable "github_repo" {
  description = "GitHub repository in owner/name format"
  type        = string
  default     = "Nightwolf37/cse415-cloud-project"
}
