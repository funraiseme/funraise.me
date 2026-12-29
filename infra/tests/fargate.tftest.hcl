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
    condition     = length(aws_cloudwatch_metric_alarm.payment_recovery) == 0 && length(aws_cloudwatch_log_metric_filter.payment_recovery) == 0
    error_message = "Do not monitor payment recovery before workers exist."
  }
  assert {
    condition = (
      length(aws_cloudwatch_dashboard.operations) == 0 &&
      length(aws_cloudwatch_metric_alarm.queue_silence) == 0 &&
      length(aws_cloudwatch_metric_alarm.worker_events) == 0 &&
      length(aws_cloudwatch_metric_alarm.mail) == 0
    )
    error_message = "Do not monitor absent services during bootstrap."
  }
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

run "recovery_monitoring" {
  command = plan
  variables {
    enable_services = true
    environment     = "staging"
  }

  assert {
    condition = (
      keys(aws_cloudwatch_log_metric_filter.payment_recovery) == ["backlog", "failure", "heartbeat", "processor", "statement"] &&
      keys(aws_cloudwatch_metric_alarm.payment_recovery) == ["backlog", "failure", "heartbeat", "processor", "statement"] &&
      alltrue([for key, filter in aws_cloudwatch_log_metric_filter.payment_recovery :
        filter.log_group_name == (key == "statement" ? "/funraise/staging/api" : "/funraise/staging/worker") &&
        filter.metric_transformation[0].namespace == "Funraise/staging" &&
        filter.metric_transformation[0].value == "1" &&
        filter.metric_transformation[0].default_value == "0" &&
        anytrue([for query in aws_cloudwatch_metric_alarm.payment_recovery[key].metric_query :
          query.id == "events" && try(
            query.metric[0].metric_name == filter.metric_transformation[0].name &&
            query.metric[0].namespace == filter.metric_transformation[0].namespace &&
            query.metric[0].period == 60 && query.metric[0].stat == "Sum", false
          )
        ])
      ])
    )
    error_message = "Use API logs for statement comparisons and worker logs for recovery sweeps."
  }

  assert {
    condition = alltrue([for key, alarm in aws_cloudwatch_metric_alarm.payment_recovery :
      alarm.alarm_actions == toset([var.alarm_topic_arn]) &&
      alarm.threshold == 1 && alarm.evaluation_periods == (contains(["processor", "statement"], key) ? 1 : 5) &&
      alarm.datapoints_to_alarm == (contains(["processor", "statement"], key) ? 1 : key == "heartbeat" ? 5 : 3) &&
      alarm.comparison_operator == (key == "heartbeat" ? "LessThanThreshold" : "GreaterThanOrEqualToThreshold") &&
      [for query in alarm.metric_query : query.expression if query.return_data] == [
        key == "heartbeat" ? "IF(running > 0, FILL(events, 0), 1)" : "FILL(events, 0)"
      ]
    ])
    error_message = "Persistent failures and backlog or five silent worker minutes must alert operators via SNS."
  }

  assert {
    condition = (
      anytrue([for query in aws_cloudwatch_metric_alarm.payment_recovery["heartbeat"].metric_query :
        query.id == "running" && try(
          query.metric[0].dimensions.ServiceName == aws_ecs_service.app["worker"].name &&
          query.metric[0].dimensions.ClusterName == aws_ecs_cluster.main.name &&
          query.metric[0].metric_name == "RunningTaskCount", false
        )
      ]) &&
      aws_cloudwatch_metric_alarm.unavailable["worker"].treat_missing_data == "breaching"
    )
    error_message = "Recovery silence needs a running-worker gate paired with the missing ECS telemetry alarm."
  }

  assert {
    condition = alltrue(flatten([
      for line, signals in {
        "Processor report discrepancy"          = ["processor"]
        "Processor report unavailable"          = ["processor"]
        "Processor report unavailable detail"   = []
        "Payment statement discrepancies"       = ["statement"]
        "Payment statement discrepancies extra" = []
        "Payment review backlog"                = ["backlog"]
        "Payment recovery sweep failed"         = ["failure", "heartbeat"]
        "Payment recovery sweep complete"       = ["heartbeat"]
        "Payment recovery sweep failed retry"   = []
        "Payment worker ready"                  = []
        } : [
        for key, filter in aws_cloudwatch_log_metric_filter.payment_recovery :
        can(regex(trim(filter.pattern, "%"), line)) == contains(signals, key)
      ]
    ]))
    error_message = "Worker outcomes must match only their intended payment signals."
  }
}

run "mail_and_operations" {
  command = plan
  variables {
    enable_services = true
    environment     = "staging"
  }

  assert {
    condition = (
      alltrue([for service in ["api", "worker"] :
      local.environment[service].SES_CONFIGURATION_SET == "funraise-staging-transactional"]) &&
      !contains(keys(local.environment.web), "SES_CONFIGURATION_SET") &&
      contains(local.send_email.Resource, "arn:aws:ses:us-west-2:123456789012:configuration-set/funraise-staging-transactional") &&
      toset(aws_sesv2_configuration_set.transactional.suppression_options[0].suppressed_reasons) == toset(["BOUNCE", "COMPLAINT"]) &&
      aws_sesv2_configuration_set_event_destination.metrics.event_destination[0].enabled &&
      toset(aws_sesv2_configuration_set_event_destination.metrics.event_destination[0].matching_event_types) == toset(["SEND", "DELIVERY", "BOUNCE", "COMPLAINT", "REJECT"]) &&
      one(aws_sesv2_configuration_set_event_destination.metrics.event_destination[0].cloud_watch_destination[0].dimension_configuration).default_dimension_value == "funraise-staging" &&
      keys(aws_cloudwatch_metric_alarm.mail) == ["Bounce", "Complaint", "Reject"] &&
      alltrue([for event, alarm in aws_cloudwatch_metric_alarm.mail :
        alarm.metric_name == event && alarm.namespace == "AWS/SES" &&
        alarm.dimensions.Funraise == "funraise-staging" &&
      alarm.alarm_actions == toset([var.alarm_topic_arn]) && alarm.treat_missing_data == "notBreaching"])
    )
    error_message = "Route both senders through SES suppression and aggregate feedback alarms for the selected environment."
  }

  assert {
    condition = (
      keys(aws_cloudwatch_metric_alarm.worker_events) == ["jobs", "notices", "vault", "verified"] &&
      alltrue([for key, filter in aws_cloudwatch_log_metric_filter.worker_events :
        filter.log_group_name == "/funraise/staging/worker" &&
        aws_cloudwatch_metric_alarm.worker_events[key].alarm_actions == toset([var.alarm_topic_arn]) &&
        aws_cloudwatch_metric_alarm.worker_events[key].metric_name == filter.metric_transformation[0].name &&
      aws_cloudwatch_metric_alarm.worker_events[key].datapoints_to_alarm == (key == "jobs" ? 3 : 1)]) &&
      alltrue([for line, key in {
        "Payment job failed"                   = "jobs"
        "Vault removal pending"                = "vault"
        "Vault removal sweep failed"           = "vault"
        "Verified statement discrepancy"       = "verified"
        "Verified statement unavailable"       = "verified"
        "Deadline email outcome unknown"       = "notices"
        "Payment notification requires review" = "notices"
      } : strcontains(aws_cloudwatch_log_metric_filter.worker_events[key].pattern, "\"${line}\"")])
    )
    error_message = "Operational worker outcomes must alert through the staging SNS topic."
  }

  assert {
    condition = (
      aws_cloudwatch_log_metric_filter.queue[0].metric_transformation[0].value == "$.waiting" &&
      aws_cloudwatch_log_metric_filter.queue[0].pattern == "{ $.event = \"payment_queue\" && $.waiting >= 0 }" &&
      anytrue([for q in aws_cloudwatch_metric_alarm.queue_silence[0].metric_query :
      q.id == "samples" && try(q.metric[0].stat == "SampleCount", false)]) &&
      anytrue([for q in aws_cloudwatch_metric_alarm.queue_silence[0].metric_query :
      q.return_data && q.expression == "IF(running > 0, FILL(samples, 0), 1)"]) &&
      aws_cloudwatch_metric_alarm.queue_silence[0].alarm_actions == toset([var.alarm_topic_arn]) &&
      alltrue([for expected in ["PaymentJobsWaiting", "PaymentJobFailures", "ProcessorReportAlerts", "VerifiedStatementAlerts", "Delivery", "Bounce", "Complaint", "RunningTaskCount"] :
        anytrue([for panel in jsondecode(aws_cloudwatch_dashboard.operations[0].dashboard_body).widgets :
      anytrue([for metric in panel.properties.metrics : metric[1] == expected])])])
    )
    error_message = "Chart queue depth including zero, failures, reconciliation, mail and service health. Alert when a running worker loses queue telemetry."
  }
}
