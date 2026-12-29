locals {
  name = "funraise-${var.environment}"
  trust = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = var.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:ecs:${var.region}:${var.account_id}:*" }
      }
    }]
  })
  parameters = { for key, path in var.parameters :
    key => "arn:aws:ssm:${var.region}:${var.account_id}:parameter${path}"
  }
  app_parameters = {
    DATABASE_URL          = local.parameters.database_url
    VALKEY_URL            = local.parameters.valkey_url
    BRAINTREE_MERCHANT_ID = local.parameters.braintree_sandbox_merchant_id
    BRAINTREE_PUBLIC_KEY  = local.parameters.braintree_sandbox_public_key
    BRAINTREE_PRIVATE_KEY = local.parameters.braintree_sandbox_private_key
  }
  secrets = {
    api     = local.app_parameters
    worker  = local.app_parameters
    migrate = { DATABASE_URL = local.parameters.migration_database_url }
    web     = {}
  }
}

resource "aws_iam_role" "execution" {
  for_each           = var.images
  name               = "${local.name}-${each.key}-execution"
  assume_role_policy = local.trust
}

resource "aws_iam_role_policy" "execution" {
  for_each = var.images
  name     = "image-logs-and-parameters"
  role     = aws_iam_role.execution[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      {
        Effect = "Allow"
        Action = ["ecr:GetAuthorizationToken"]
        # ECR authorization has no repository resource. Image reads below are limited to this task's repository.
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
        Resource = "arn:aws:ecr:${var.region}:${var.account_id}:repository/${each.value.repository}"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.task[each.key].arn}:*"
      }
      ], each.key == "web" ? [] : [{
        Effect   = "Allow"
        Action   = ["ssm:GetParameters"]
        Resource = values(local.secrets[each.key])
    }])
  })
}

resource "aws_iam_role" "api" {
  name               = "${local.name}-api-task"
  assume_role_policy = local.trust
}

resource "aws_iam_role_policy" "api" {
  name = "private-images-and-mail"
  role = aws_iam_role.api.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.images.arn}/post-images/*"
      },
      local.send_email
    ]
  })
}


locals {
  send_email = {
    Effect = "Allow"
    Action = ["ses:SendEmail"]
    Resource = [
      "arn:aws:ses:${var.region}:${var.account_id}:identity/${var.ses_identity}",
      "arn:aws:ses:${var.region}:${var.account_id}:configuration-set/${aws_sesv2_configuration_set.transactional.configuration_set_name}"
    ]
    Condition = { StringEquals = { "ses:FromAddress" = var.email_from } }
  }
}

resource "aws_iam_role" "worker" {
  name               = "${local.name}-worker-task"
  assume_role_policy = local.trust
}

resource "aws_iam_role_policy" "worker" {
  name = "payment-notifications"
  role = aws_iam_role.worker.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [local.send_email]
  })
}
