terraform {
  required_version = ">= 1.10.0"

  backend "s3" {
    bucket       = "studynest-tfstate-711419313796-eu-north-1"
    key          = "aws/prod/terraform.tfstate"
    region       = "eu-north-1"
    encrypt      = true
    use_lockfile = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = "studynest"
      ManagedBy = "terraform"
    }
  }
}

# One-way dependency: infra/aws reads outputs from infra/gcp remote state
data "terraform_remote_state" "gcp" {
  backend = "gcs"
  config = {
    bucket = "${var.gcp_project_id}-tfstate"
    prefix = "gcp/prod"
  }
}

locals {
  materials_bucket_name = "studynest-materials-${var.aws_account_id}-${var.aws_region}"
  gcp_api_url           = data.terraform_remote_state.gcp.outputs.api_url
  gcp_hosting_url       = data.terraform_remote_state.gcp.outputs.hosting_url
  gcp_api_sa_unique_id  = data.terraform_remote_state.gcp.outputs.api_service_account_unique_id
  callback_secret       = data.terraform_remote_state.gcp.outputs.callback_secret
}

# 1. Private S3 Bucket for study materials (Block Public Access + SSE-S3 + CORS + Quarantine expiry)
resource "aws_s3_bucket" "materials" {
  bucket        = local.materials_bucket_name
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "materials" {
  bucket                  = aws_s3_bucket.materials.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "materials" {
  bucket = aws_s3_bucket.materials.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "materials" {
  bucket = aws_s3_bucket.materials.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_cors_configuration" "materials" {
  bucket = aws_s3_bucket.materials.id

  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["PUT", "GET", "HEAD"]
    allowed_origins = [
      local.gcp_hosting_url,
      "https://${var.gcp_project_id}-web.firebaseapp.com",
      "http://localhost:5173",
    ]
    expose_headers  = ["ETag"]
    max_age_seconds = 3600
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "materials" {
  bucket = aws_s3_bucket.materials.id

  rule {
    id     = "expire-quarantined-files"
    status = "Enabled"

    filter {
      prefix = "quarantine/"
    }

    expiration {
      days = 7
    }
  }
}

# 2. AWS Secrets Manager holding the callback HMAC secret (synced from GCP state)
resource "aws_secretsmanager_secret" "callback_hmac" {
  name                    = "studynest/callback-hmac"
  description             = "HMAC key used by AWS Lambda to sign callbacks to GCP Cloud Run"
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "callback_hmac" {
  secret_id     = aws_secretsmanager_secret.callback_hmac.id
  secret_string = local.callback_secret
}

# 3. Cross-Cloud IAM Role trusted by GCP Cloud Run SA via Google OIDC (zero AWS access keys!)
data "aws_iam_policy_document" "gcp_presigner_trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = ["accounts.google.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "accounts.google.com:aud"
      values   = [local.gcp_api_sa_unique_id]
    }

    condition {
      test     = "StringEquals"
      variable = "accounts.google.com:sub"
      values   = [local.gcp_api_sa_unique_id]
    }

    condition {
      test     = "StringEquals"
      variable = "accounts.google.com:oaud"
      values   = ["sts.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "gcp_s3_presigner" {
  name               = "studynest-gcp-s3-presigner"
  assume_role_policy = data.aws_iam_policy_document.gcp_presigner_trust.json
}

data "aws_iam_policy_document" "gcp_s3_presigner_policy" {
  statement {
    sid    = "PresignUploadsAndDownloads"
    effect = "Allow"
    actions = [
      "s3:PutObject",
      "s3:GetObject",
    ]
    resources = [
      "${aws_s3_bucket.materials.arn}/uploads/*",
    ]
  }
}

resource "aws_iam_role_policy" "gcp_s3_presigner" {
  name   = "s3-uploads-presign"
  role   = aws_iam_role.gcp_s3_presigner.id
  policy = data.aws_iam_policy_document.gcp_s3_presigner_policy.json
}

# 4. Event-Driven Verifier Lambda Function (triggered by S3 ObjectCreated on uploads/)
data "archive_file" "verifier_zip" {
  type        = "zip"
  source_dir  = "${path.module}/../../apps/verifier-lambda/dist"
  output_path = "${path.module}/../../apps/verifier-lambda/verifier-lambda.zip"
}

resource "aws_cloudwatch_log_group" "verifier" {
  name              = "/aws/lambda/studynest-material-verifier"
  retention_in_days = 7
}

data "aws_iam_policy_document" "lambda_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "verifier_lambda" {
  name               = "studynest-verifier-lambda-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume_role.json
}

data "aws_iam_policy_document" "verifier_lambda_permissions" {
  statement {
    sid    = "CloudWatchLogs"
    effect = "Allow"
    actions = [
      "logs:CreateLogStream",
      "logs:PutLogEvents",
    ]
    resources = [
      "${aws_cloudwatch_log_group.verifier.arn}:*",
    ]
  }

  statement {
    sid    = "ReadAndRemoveUploads"
    effect = "Allow"
    actions = [
      "s3:GetObject",
      "s3:DeleteObject",
    ]
    resources = [
      "${aws_s3_bucket.materials.arn}/uploads/*",
    ]
  }

  statement {
    sid    = "WriteQuarantine"
    effect = "Allow"
    actions = [
      "s3:PutObject",
    ]
    resources = [
      "${aws_s3_bucket.materials.arn}/quarantine/*",
    ]
  }

  statement {
    sid    = "ReadCallbackSecret"
    effect = "Allow"
    actions = [
      "secretsmanager:GetSecretValue",
    ]
    resources = [
      aws_secretsmanager_secret.callback_hmac.arn,
    ]
  }
}

resource "aws_iam_role_policy" "verifier_lambda" {
  name   = "verifier-least-privilege"
  role   = aws_iam_role.verifier_lambda.id
  policy = data.aws_iam_policy_document.verifier_lambda_permissions.json
}

resource "aws_lambda_function" "verifier" {
  function_name    = "studynest-material-verifier"
  role             = aws_iam_role.verifier_lambda.arn
  runtime          = "nodejs20.x"
  handler          = "index.handler"
  filename         = data.archive_file.verifier_zip.output_path
  source_code_hash = data.archive_file.verifier_zip.output_base64sha256
  memory_size      = 256
  timeout          = 30

  environment {
    variables = {
      API_BASE_URL        = local.gcp_api_url
      CALLBACK_SECRET_ARN = aws_secretsmanager_secret.callback_hmac.arn
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.verifier,
    aws_iam_role_policy.verifier_lambda,
    aws_secretsmanager_secret_version.callback_hmac,
  ]
}

resource "aws_lambda_permission" "allow_s3" {
  statement_id   = "AllowExecutionFromS3MaterialsBucket"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.verifier.function_name
  principal      = "s3.amazonaws.com"
  source_arn     = aws_s3_bucket.materials.arn
  source_account = var.aws_account_id
}

resource "aws_s3_bucket_notification" "materials_upload" {
  bucket = aws_s3_bucket.materials.id

  lambda_function {
    lambda_function_arn = aws_lambda_function.verifier.arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "uploads/"
  }

  depends_on = [aws_lambda_permission.allow_s3]
}
