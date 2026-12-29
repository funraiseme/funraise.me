# Every sender in this sandbox uses the same suppression policy. Publish only
# aggregate events, with no recipient, message ID or user-controlled dimensions.
resource "aws_sesv2_configuration_set" "transactional" {
  configuration_set_name = "${local.name}-transactional"
  suppression_options {
    suppressed_reasons = ["BOUNCE", "COMPLAINT"]
  }
}

resource "aws_sesv2_configuration_set_event_destination" "metrics" {
  configuration_set_name = aws_sesv2_configuration_set.transactional.configuration_set_name
  event_destination_name = "delivery"
  event_destination {
    enabled              = true
    matching_event_types = ["SEND", "DELIVERY", "BOUNCE", "COMPLAINT", "REJECT"]
    cloud_watch_destination {
      dimension_configuration {
        dimension_name          = "Funraise"
        dimension_value_source  = "MESSAGE_TAG"
        default_dimension_value = local.name
      }
    }
  }
}

locals {
  mail_metrics = ["Send", "Delivery", "Bounce", "Complaint", "Reject"]
  mail_failures = {
    Bounce    = "Investigate permanent delivery failures and confirm suppression before any new send."
    Complaint = "Investigate consent and confirm complaint suppression. Do not retry."
    Reject    = "Inspect SES rejection evidence and the sending configuration before resuming delivery."
  }
}

# The restricted sandbox should send only to designated recipients. A single
# adverse event warrants review. Silence is normal when nobody requests mail.
resource "aws_cloudwatch_metric_alarm" "mail" {
  for_each            = var.enable_services ? local.mail_failures : {}
  alarm_name          = "${local.name}-ses-${lower(each.key)}"
  alarm_description   = each.value
  alarm_actions       = [var.alarm_topic_arn]
  namespace           = "AWS/SES"
  metric_name         = each.key
  dimensions          = { Funraise = local.name }
  statistic           = "Sum"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  period              = 300
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
}
