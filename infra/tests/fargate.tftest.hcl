mock_provider "aws" {
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/task" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:us-west-2:123456789012:task-definition/example:1" }
  }
  mock_resource "aws_ecs_cluster" {
    defaults = { id = "arn:aws:ecs:us-west-2:123456789012:cluster/example" }
  }
}

variables {
  account_id      = "123456789012"
  region          = "us-west-2"
  environment     = "test"
  api_origin      = "https://api.example.test"
  web_origin      = "https://web.example.test"
  email_from      = "notify@example.test"
  ses_identity    = "example.test"
  alarm_topic_arn = "arn:aws:sns:us-west-2:123456789012:alerts"
  images = { for target in ["api", "worker", "web", "migrate"] :
    target => { repository = target, digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
  }
  parameters = {
    database_url                  = "/test/database"
    migration_database_url        = "/test/migration"
    valkey_url                    = "/test/valkey"
    braintree_sandbox_merchant_id = "/test/merchant"
    braintree_sandbox_public_key  = "/test/public"
    braintree_sandbox_private_key = "/test/private"
  }
  network = {
    private_subnets = ["subnet-0000aaaa", "subnet-0000bbbb"]
    security_groups = { api = "sg-0000aaaa", worker = "sg-0000bbbb", web = "sg-0000cccc", migrate = "sg-0000dddd" }
    target_groups = {
      api = "arn:aws:elasticloadbalancing:us-west-2:123456789012:targetgroup/api/0000000000000000"
      web = "arn:aws:elasticloadbalancing:us-west-2:123456789012:targetgroup/web/1111111111111111"
    }
  }
}

run "bootstrap" {
  command = plan
  assert {
    condition     = length(aws_ecs_task_definition.task) == 4 && length(aws_ecs_service.app) == 0
    error_message = "Bootstrap must define all four tasks without starting services before migration."
  }
  assert {
    condition     = length(local.secrets.web) == 0 && keys(local.secrets.migrate) == ["DATABASE_URL"]
    error_message = "Web receives no secrets and the migration task receives only the migration database URL."
  }
}

run "services" {
  command = plan
  variables {
    enable_services = true
  }
  assert {
    condition = (
      local.environment.worker.EMAIL_FROM == var.email_from &&
      jsondecode(aws_iam_role_policy.worker.policy).Statement == [local.send_email] &&
      local.send_email.Action == ["ses:SendEmail"] &&
      local.send_email.Condition.StringEquals["ses:FromAddress"] == var.email_from
    )
    error_message = "The worker may only send mail using the configured sender."
  }
  assert {
    condition     = keys(aws_ecs_service.app) == ["api", "web", "worker"] && keys(aws_cloudwatch_metric_alarm.unavailable) == keys(aws_ecs_service.app)
    error_message = "Every long-running service needs an availability alarm."
  }
  assert {
    condition     = alltrue([for service in aws_ecs_service.app : !service.network_configuration[0].assign_public_ip])
    error_message = "Fargate services must stay in private subnets."
  }
}

run "reject_shared_database_credentials" {
  command = plan
  variables {
    parameters = {
      database_url                  = "/test/database"
      migration_database_url        = "/test/database"
      valkey_url                    = "/test/valkey"
      braintree_sandbox_merchant_id = "/test/merchant"
      braintree_sandbox_public_key  = "/test/public"
      braintree_sandbox_private_key = "/test/private"
    }
  }
  expect_failures = [var.parameters]
}
