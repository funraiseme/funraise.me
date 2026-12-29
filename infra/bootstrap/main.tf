variable "region" {
  type = string
  validation {
    condition     = can(regex("^[a-z]+-[a-z]+-[0-9]+$", var.region))
    error_message = "Supply a staging region in the commercial AWS partition."
  }
}

variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Supply the dedicated twelve-digit staging account."
  }
}

variable "deployment_policy_arn" {
  description = "Existing operator-reviewed customer-managed policy for the application infrastructure only."
  type        = string
  validation {
    condition     = can(regex("^arn:aws:iam::${var.account_id}:policy/funraise-staging-[a-z0-9-]+$", var.deployment_policy_arn))
    error_message = "Use a dedicated funraise-staging-* policy in the same account."
  }
}

locals {
  prefix       = "funraise-staging"
  state_bucket = "${local.prefix}-state-${var.account_id}-${var.region}"
  state_arn    = "arn:aws:s3:::${local.state_bucket}"
  alert_topic  = "${local.prefix}-alerts"
  alert_arn    = "arn:aws:sns:${var.region}:${var.account_id}:${local.alert_topic}"
  repositories = { for task in ["api", "web", "worker", "migrate"] : task => "${local.prefix}/${task}" }
}

# Bootstrap state must itself live in a separate, operator-managed backend.
resource "aws_s3_bucket" "state" {
  bucket        = local.state_bucket
  force_destroy = false
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "state" {
  bucket = aws_s3_bucket.state.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket     = aws_s3_bucket.state.id
  depends_on = [aws_s3_bucket_public_access_block.state]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [local.state_arn, "${local.state_arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# Keep every release digest through its rollback window. Retire old releases
# separately only after confirming no verified manifest still needs them.
resource "aws_ecr_repository" "task" {
  for_each             = local.repositories
  name                 = each.value
  image_tag_mutability = "IMMUTABLE"
  force_delete         = false
  image_scanning_configuration {
    scan_on_push = true
  }
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_sns_topic" "alerts" {
  name = local.alert_topic
}

resource "aws_sns_topic_policy" "alarms" {
  arn = aws_sns_topic.alerts.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "StagingCloudWatchAlarms"
      Effect    = "Allow"
      Principal = { Service = "cloudwatch.amazonaws.com" }
      Action    = "sns:Publish"
      Resource  = local.alert_arn
      Condition = {
        StringEquals = { "aws:SourceAccount" = var.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:cloudwatch:${var.region}:${var.account_id}:alarm:${local.prefix}-*" }
      }
    }]
  })
}

output "staging_role" {
  value = aws_iam_role.deploy.arn
}

output "staging_config_fragment" {
  value = {
    account_id      = var.account_id
    region          = var.region
    environment     = "staging"
    bucket          = aws_s3_bucket.state.bucket
    repositories    = { for key, repo in aws_ecr_repository.task : key => repo.name }
    alarm_topic_arn = aws_sns_topic.alerts.arn
  }
}
