locals {
  operations_namespace = "Funraise/${var.environment}"
  # Exact quoted phrases avoid consuming the limited worker log regex budget.
  worker_events = {
    jobs = {
      metric      = "PaymentJobFailures"
      pattern     = "\"Payment job failed\""
      description = "Repeated job failures. Check the queue, payment claims and provider status before taking action."
    }
    vault = {
      metric      = "VaultRemovalAlerts"
      pattern     = "?\"Vault removal pending\" ?\"Vault removal sweep failed\""
      description = "Inspect pending vaulted card removals and processor availability. Confirm deletion through the processor."
    }
    verified = {
      metric      = "VerifiedStatementAlerts"
      pattern     = "?\"Verified statement discrepancy\" ?\"Verified statement unavailable\""
      description = "Inspect the verified adjustment statement source and compare it with the ledger before any adjustment."
    }
    notices = {
      metric      = "EmailReviewAlerts"
      pattern     = "?\"Deadline email outcome unknown\" ?\"Payment notification requires review\""
      description = "Check SES delivery evidence. Do not repeat an ambiguous email submission."
    }
  }
}

resource "aws_cloudwatch_log_metric_filter" "worker_events" {
  for_each       = var.enable_services ? local.worker_events : {}
  name           = "${local.name}-worker-${each.key}"
  log_group_name = aws_cloudwatch_log_group.task["worker"].name
  pattern        = each.value.pattern
  metric_transformation {
    name          = each.value.metric
    namespace     = local.operations_namespace
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "worker_events" {
  for_each            = aws_cloudwatch_log_metric_filter.worker_events
  alarm_name          = each.value.name
  alarm_description   = local.worker_events[each.key].description
  alarm_actions       = [var.alarm_topic_arn]
  namespace           = each.value.metric_transformation[0].namespace
  metric_name         = each.value.metric_transformation[0].name
  statistic           = "Sum"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  period              = 60
  # A transient job failure may recover. Unknown email outcomes, statements
  # and outstanding deletions need review even when they happen only once.
  evaluation_periods  = each.key == "jobs" ? 5 : 1
  datapoints_to_alarm = each.key == "jobs" ? 3 : 1
  treat_missing_data  = "notBreaching"
}

resource "aws_cloudwatch_log_metric_filter" "queue" {
  count          = var.enable_services ? 1 : 0
  name           = "${local.name}-payment-queue"
  log_group_name = aws_cloudwatch_log_group.task["worker"].name
  pattern        = "{ $.event = \"payment_queue\" && $.waiting >= 0 }"
  metric_transformation {
    name      = "PaymentJobsWaiting"
    namespace = local.operations_namespace
    value     = "$.waiting"
  }
}

# Depth alone cannot distinguish a stall from a burst. Watch for lost samples
# while ECS reports a running worker. The ECS alarm handles task/telemetry loss.
resource "aws_cloudwatch_metric_alarm" "queue_silence" {
  count               = var.enable_services ? 1 : 0
  alarm_name          = "${local.name}-queue-telemetry"
  alarm_description   = "No queue samples for five minutes. Inspect worker health, Valkey connectivity and log delivery."
  alarm_actions       = [var.alarm_topic_arn]
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  evaluation_periods  = 5
  datapoints_to_alarm = 5
  treat_missing_data  = "notBreaching"

  metric_query {
    id          = "samples"
    return_data = false
    metric {
      namespace   = local.operations_namespace
      metric_name = aws_cloudwatch_log_metric_filter.queue[0].metric_transformation[0].name
      period      = 60
      stat        = "SampleCount"
    }
  }
  metric_query {
    id          = "running"
    return_data = false
    metric {
      namespace   = "ECS/ContainerInsights"
      metric_name = "RunningTaskCount"
      dimensions  = { ClusterName = aws_ecs_cluster.main.name, ServiceName = aws_ecs_service.app["worker"].name }
      period      = 60
      stat        = "Maximum"
    }
  }
  metric_query {
    id          = "signal"
    expression  = "IF(running > 0, FILL(samples, 0), 1)"
    return_data = true
  }
}

resource "aws_cloudwatch_dashboard" "operations" {
  count          = var.enable_services ? 1 : 0
  dashboard_name = "${local.name}-${var.region}-operations"
  dashboard_body = jsonencode({
    widgets = [for i, panel in [
      {
        title   = "Payment jobs waiting"
        stat    = "Maximum"
        metrics = [[local.operations_namespace, aws_cloudwatch_log_metric_filter.queue[0].metric_transformation[0].name]]
      },
      {
        title   = "Job failures and account cleanup"
        stat    = "Sum"
        metrics = [for key in ["jobs", "vault"] : [local.operations_namespace, local.worker_events[key].metric]]
      },
      {
        title = "Payment recovery and reconciliation"
        stat  = "Sum"
        metrics = concat(
          [for key in ["backlog", "failure", "processor", "statement"] : [local.operations_namespace, local.recovery_signals[key].metric]],
          [[local.operations_namespace, local.worker_events.verified.metric]]
        )
      },
      {
        title = "Email delivery and manual review"
        stat  = "Sum"
        metrics = concat(
          [for metric in local.mail_metrics : ["AWS/SES", metric, "Funraise", local.name]],
          [[local.operations_namespace, local.worker_events.notices.metric]]
        )
      },
      {
        title   = "Running tasks"
        stat    = "Minimum"
        metrics = [for service in aws_ecs_service.app : ["ECS/ContainerInsights", "RunningTaskCount", "ClusterName", local.name, "ServiceName", service.name]]
      },
      {
        title   = "Worker recovery outcomes"
        stat    = "Sum"
        metrics = [[local.operations_namespace, local.recovery_signals.heartbeat.metric]]
      }
      ] : {
      type       = "metric"
      x          = i % 2 * 12
      y          = floor(i / 2) * 6
      width      = 12
      height     = 6
      properties = merge(panel, { region = var.region, period = 60, view = "timeSeries" })
    }]
  })
}

output "operations_dashboard" {
  value = one(aws_cloudwatch_dashboard.operations[*].dashboard_name)
}
