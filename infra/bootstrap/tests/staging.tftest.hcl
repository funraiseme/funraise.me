mock_provider "aws" {
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:us-west-2:123456789012:funraise-staging-alerts" }
  }
}

variables {
  account_id            = "123456789012"
  region                = "us-west-2"
  deployment_policy_arn = "arn:aws:iam::123456789012:policy/funraise-staging-infrastructure"
}

run "staging_foundation" {
  command = plan
  assert {
    condition = (
      aws_s3_bucket_versioning.state.versioning_configuration[0].status == "Enabled" &&
      aws_s3_bucket_public_access_block.state.block_public_acls &&
      aws_s3_bucket_public_access_block.state.ignore_public_acls &&
      aws_s3_bucket_public_access_block.state.block_public_policy &&
      aws_s3_bucket_public_access_block.state.restrict_public_buckets &&
      one(aws_s3_bucket_server_side_encryption_configuration.state.rule).apply_server_side_encryption_by_default[0].sse_algorithm == "AES256" &&
      jsondecode(aws_s3_bucket_policy.state.policy).Statement[0].Condition.Bool["aws:SecureTransport"] == "false"
    )
    error_message = "State and verified release artifacts require versioning, private access, encryption and HTTPS."
  }

  assert {
    condition = (
      keys(output.staging_config_fragment.repositories) == ["api", "migrate", "web", "worker"] &&
      alltrue([for key, repo in aws_ecr_repository.task :
        repo.name == "funraise-staging/${key}" && repo.image_tag_mutability == "IMMUTABLE" &&
      repo.image_scanning_configuration[0].scan_on_push && !repo.force_delete])
    )
    error_message = "Every image target needs an immutable, scanned repository with rollback digests retained."
  }
  assert {
    condition = (
      jsondecode(aws_iam_role.deploy.assume_role_policy).Statement[0].Condition.StringEquals == {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "repo:funraiseme/funraise.me:environment:staging"
      } &&
      jsondecode(aws_iam_role_policy.publish.policy).Statement[4].Resource == "arn:aws:s3:::funraise-staging-state-123456789012-us-west-2/staging/terraform.tfstate.tflock" &&
      alltrue([for grant in jsondecode(aws_iam_role_policy.publish.policy).Statement :
      grant.Sid == "ReleaseLockOnly" || !contains(grant.Action, "s3:DeleteObject")])
    )
    error_message = "Only this staging environment may assume the role. Delete permission is limited to the native lock."
  }
  assert {
    condition = (
      jsondecode(aws_sns_topic_policy.alarms.policy).Statement[0].Principal.Service == "cloudwatch.amazonaws.com" &&
      jsondecode(aws_sns_topic_policy.alarms.policy).Statement[0].Condition.ArnLike["aws:SourceArn"] == "arn:aws:cloudwatch:us-west-2:123456789012:alarm:funraise-staging-*"
    )
    error_message = "CloudWatch publication must be limited to this region, account and environment."
  }
}

run "reject_cross_account_policy" {
  command = plan
  variables {
    deployment_policy_arn = "arn:aws:iam::123456789013:policy/funraise-staging-infrastructure"
  }
  expect_failures = [var.deployment_policy_arn]
}
