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

variable "github_sub_prefix" {
  description = "GitHub OIDC sub claim prefix (includes immutable owner/repo IDs)"
  type        = string
  default     = "repo:Nightwolf37@79461296/cse415-cloud-project@1479770582"
}
