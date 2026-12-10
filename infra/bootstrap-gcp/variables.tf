variable "gcp_project_id" {
  description = "GCP Project ID"
  type        = string
  default     = "studynest-cse415"
}

variable "gcp_region" {
  description = "GCP Region"
  type        = string
  default     = "europe-west3"
}

variable "github_repo" {
  description = "GitHub repository in owner/name format"
  type        = string
  default     = "Nightwolf37/cse415-cloud-project"
}
