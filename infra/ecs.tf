locals {
  ports  = { web = 3100, api = 3200 }
  counts = { web = 2, api = 2, worker = 1 }
  environment = {
    api = {
      PORT                  = tostring(local.ports.api)
      WEB_ORIGIN            = var.web_origin
      EMAIL_FROM            = var.email_from
      SES_CONFIGURATION_SET = aws_sesv2_configuration_set.transactional.configuration_set_name
      FUNRAISE_IMAGE_BUCKET = aws_s3_bucket.images.id
    }
    web = { API_ORIGIN = var.api_origin, WEB_ORIGIN = var.web_origin }
    worker = {
      EMAIL_FROM            = var.email_from
      SES_CONFIGURATION_SET = aws_sesv2_configuration_set.transactional.configuration_set_name
    }
    migrate = {}
  }
}

resource "aws_ecs_cluster" "main" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enhanced"
  }
}

resource "aws_cloudwatch_log_group" "task" {
  for_each          = var.images
  name              = "/funraise/${var.environment}/${each.key}"
  retention_in_days = 30
}

resource "aws_ecs_task_definition" "task" {
  for_each                 = var.images
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "512"
  memory                   = "1024"
  execution_role_arn       = aws_iam_role.execution[each.key].arn
  task_role_arn            = lookup({ api = aws_iam_role.api.arn, worker = aws_iam_role.worker.arn }, each.key, null)
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([{
    name            = each.key
    image           = "${var.account_id}.dkr.ecr.${var.region}.amazonaws.com/${each.value.repository}@${each.value.digest}"
    essential       = true
    stopTimeout     = 120
    linuxParameters = { initProcessEnabled = true }
    portMappings    = contains(keys(local.ports), each.key) ? [{ containerPort = local.ports[each.key], protocol = "tcp" }] : []
    environment = [for name, value in merge({ NODE_ENV = "production", FUNRAISE_PREVIEW = "0" }, local.environment[each.key]) :
      { name = name, value = value }
    ]
    secrets = [for name, arn in local.secrets[each.key] : { name = name, valueFrom = arn }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.task[each.key].name
        awslogs-region        = var.region
        awslogs-stream-prefix = each.key
      }
    }
  }])
}

resource "aws_ecs_service" "app" {
  for_each              = var.enable_services ? local.counts : {}
  name                  = "${local.name}-${each.key}"
  cluster               = aws_ecs_cluster.main.id
  task_definition       = aws_ecs_task_definition.task[each.key].arn
  desired_count         = each.value
  launch_type           = "FARGATE"
  wait_for_steady_state = true
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    assign_public_ip = false
    subnets          = var.network.private_subnets
    security_groups  = [var.network.security_groups[each.key]]
  }
  dynamic "load_balancer" {
    for_each = contains(keys(local.ports), each.key) ? [each.key] : []
    content {
      target_group_arn = var.network.target_groups[each.key]
      container_name   = each.key
      container_port   = local.ports[each.key]
    }
  }
  depends_on = [aws_iam_role_policy.execution, aws_iam_role_policy.api, aws_iam_role_policy.worker, aws_s3_bucket_policy.images, aws_sesv2_configuration_set_event_destination.metrics]
}

resource "aws_cloudwatch_metric_alarm" "unavailable" {
  for_each            = aws_ecs_service.app
  alarm_name          = "${local.name}-${each.key}-no-running-tasks"
  alarm_description   = "No running Fargate tasks for five minutes. Inspect the ECS service events and task exit reasons."
  namespace           = "ECS/ContainerInsights"
  metric_name         = "RunningTaskCount"
  dimensions          = { ClusterName = aws_ecs_cluster.main.name, ServiceName = each.value.name }
  comparison_operator = "LessThanThreshold"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = [var.alarm_topic_arn]
}

output "migration_task" {
  value = {
    cluster         = aws_ecs_cluster.main.arn
    task_definition = aws_ecs_task_definition.task["migrate"].arn
    launch_type     = "FARGATE"
    network_configuration = {
      awsvpcConfiguration = {
        assignPublicIp = "DISABLED"
        subnets        = var.network.private_subnets
        securityGroups = [var.network.security_groups.migrate]
      }
    }
  }
}

output "image_bucket" {
  value = aws_s3_bucket.images.id
}

output "deployed_images" {
  value = var.images
}

output "service_revisions" {
  value = { for key, service in aws_ecs_service.app : service.name => aws_ecs_task_definition.task[key].arn }
}
