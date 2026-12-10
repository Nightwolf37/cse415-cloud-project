output "tfstate_bucket" {
  description = "S3 bucket storing Terraform remote state for infra/aws"
  value       = aws_s3_bucket.tfstate.bucket
}

output "github_oidc_provider_arn" {
  description = "ARN of the GitHub OIDC provider"
  value       = aws_iam_openid_connect_provider.github.arn
}

output "github_plan_role_arn" {
  description = "IAM role ARN for GitHub Actions PR terraform plan"
  value       = aws_iam_role.github_plan.arn
}

output "github_deploy_role_arn" {
  description = "IAM role ARN for GitHub Actions main branch terraform apply"
  value       = aws_iam_role.github_deploy.arn
}
