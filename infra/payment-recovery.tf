locals {
  # The worker emits one outcome every minute even without donations. An explicit
  # failure counts as liveness so an outage produces only the failure alert.
  recovery_signals = {
    processor = {
      metric      = "ProcessorReportAlerts"
      pattern     = "%^Processor\\sreport\\sdiscrepancy\\s*$|^Processor\\sreport\\sunavailable\\s*$%"
      description = "Check the latest sandbox processor report against the ledger and investigate incomplete retrieval before adjusting funds."
    }
    statement = {
      metric      = "PaymentStatementDiscrepancies"
      pattern     = "%^Payment\\sstatement\\sdiscrepancies\\s*$%"
      description = "An administrator found statement discrepancies. Review the comparison with the operator before recording adjustments."
    }
    backlog = {
      metric      = "PaymentReviewBacklog"
      pattern     = "%^Payment\\sreview\\sbacklog\\s*$%"
      description = "Payment reviews persist. Inspect the staff payment queues and compare orders with processor evidence before taking action."
    }
    failure = {
      metric      = "PaymentRecoveryFailures"
      pattern     = "%^Payment\\srecovery\\ssweep\\sfailed\\s*$%"
      description = "Repeated payment recovery failures. Check the worker logs, database and sandbox provider connectivity."
    }
    heartbeat = {
      metric      = "PaymentRecoveryOutcomes"
      pattern     = "%^Payment\\srecovery\\ssweep\\scomplete\\s*$|^Payment\\srecovery\\ssweep\\sfailed\\s*$%"
      description = "Running workers have stopped reporting payment recovery outcomes. Check the sweep and log delivery."
    }
  }
}

resource "aws_cloudwatch_log_metric_filter" "payment_recovery" {
  for_each       = var.enable_services ? local.recovery_signals : {}
  name           = "${local.name}-payment-recovery-${each.key}"
  log_group_name = aws_cloudwatch_log_group.task[each.key == "statement" ? "api" : "worker"].name
  pattern        = each.value.pattern

  metric_transformation {
    name          = each.value.metric
    namespace     = "Funraise/${var.environment}"
    value         = "1"
    default_value = "0"
  }
}

# Count affected minutes, not messages. Two workers can overlap on deployment.
# A brief restart or one transient provider error must not page an operator.
resource "aws_cloudwatch_metric_alarm" "payment_recovery" {
  for_each            = aws_cloudwatch_log_metric_filter.payment_recovery
  alarm_name          = each.value.name
  alarm_description   = local.recovery_signals[each.key].description
  alarm_actions       = [var.alarm_topic_arn]
  comparison_operator = each.key == "heartbeat" ? "LessThanThreshold" : "GreaterThanOrEqualToThreshold"
  threshold           = 1
  evaluation_periods  = contains(["processor", "statement"], each.key) ? 1 : 5
  datapoints_to_alarm = contains(["processor", "statement"], each.key) ? 1 : each.key == "heartbeat" ? 5 : 3
  treat_missing_data  = "notBreaching"

  metric_query {
    id          = "events"
    return_data = false
    metric {
      namespace   = each.value.metric_transformation[0].namespace
      metric_name = each.value.metric_transformation[0].name
      period      = 60
      stat        = "Sum"
    }
  }

  # Silent log groups publish no datapoints. Only count silence while ECS
  # reports a worker. The unavailable alarm covers missing ECS telemetry.
  dynamic "metric_query" {
    for_each = each.key == "heartbeat" ? [true] : []
    content {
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
  }

  metric_query {
    id          = "signal"
    expression  = each.key == "heartbeat" ? "IF(running > 0, FILL(events, 0), 1)" : "FILL(events, 0)"
    return_data = true
  }
}
