# GitHub's OIDC provider is shared by the account. Require it to exist already.
resource "aws_iam_role" "deploy" {
  name = "${local.prefix}-release"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = "arn:aws:iam::${var.account_id}:oidc-provider/token.actions.githubusercontent.com" }
      Condition = { StringEquals = {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "repo:funraiseme/funraise.me:environment:staging"
      } }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "infrastructure" {
  role       = aws_iam_role.deploy.name
  policy_arn = var.deployment_policy_arn
}

resource "aws_iam_role_policy" "publish" {
  role = aws_iam_role.deploy.id
  name = "staging-release-artifacts"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "RegistryLogin"
        Effect = "Allow"
        Action = ["ecr:GetAuthorizationToken"]
        # ECR login has no repository resource. Push access is restricted below.
        Resource = "*"
      },
      {
        Sid      = "PushImages"
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:CompleteLayerUpload", "ecr:GetDownloadUrlForLayer", "ecr:InitiateLayerUpload", "ecr:PutImage", "ecr:UploadLayerPart"]
        Resource = [for repo in aws_ecr_repository.task : "arn:aws:ecr:${var.region}:${var.account_id}:repository/${repo.name}"]
      },
      {
        Sid      = "ListDedicatedStateBucket"
        Effect   = "Allow"
        Action   = ["s3:ListBucket", "s3:GetBucketLocation"]
        Resource = local.state_arn
      },
      {
        Sid      = "StateAndArtifacts"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject"]
        Resource = [for key in ["terraform.tfstate", "terraform.tfstate.tflock", "releases/*", "verified/*"] : "${local.state_arn}/staging/${key}"]
      },
      {
        Sid      = "ReleaseLockOnly"
        Effect   = "Allow"
        Action   = ["s3:DeleteObject"]
        Resource = "${local.state_arn}/staging/terraform.tfstate.tflock"
      }
    ]
  })
}
