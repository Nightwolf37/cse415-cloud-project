output "materials_bucket_name" {
  description = "Private AWS S3 bucket storing uploaded study materials"
  value       = aws_s3_bucket.materials.bucket
}

output "presigner_role_arn" {
  description = "AWS IAM role ARN assumed by GCP Cloud Run via Google OIDC"
  value       = aws_iam_role.gcp_s3_presigner.arn
}

output "verifier_lambda_name" {
  description = "AWS Lambda function name triggered on S3 ObjectCreated events"
  value       = aws_lambda_function.verifier.function_name
}

output "callback_secret_arn" {
  description = "AWS Secrets Manager ARN storing the Lambda->Cloud Run HMAC key"
  value       = aws_secretsmanager_secret.callback_hmac.arn
}
