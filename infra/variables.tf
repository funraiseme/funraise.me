variable "region" {
  type        = string
  description = "AWS region containing the ECR repositories, VPC, SSM parameters and verified SES identity."
}

variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Choose the twelve-digit deployment account explicitly."
  }
}

variable "environment" {
  type = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,19}$", var.environment))
    error_message = "Use a short lowercase environment name."
  }
}

variable "enable_services" {
  type        = bool
  default     = false
  description = "Enable only after granting IAM access and running the migration task successfully."
}

variable "images" {
  description = "Immutable ECR repository paths and sha256 digests from each Dockerfile target."
  type = object({
    api     = object({ repository = string, digest = string })
    worker  = object({ repository = string, digest = string })
    migrate = object({ repository = string, digest = string })
    web     = object({ repository = string, digest = string })
  })
  validation {
    condition = alltrue([for image in var.images :
      can(regex("^sha256:[a-f0-9]{64}$", image.digest)) && can(regex("^[a-z0-9][a-z0-9._/-]+$", image.repository))
    ])
    error_message = "Supply ECR repository names without registry and complete sha256 digests."
  }
}

variable "network" {
  description = "Existing private subnets, task security groups, and IP-based ALB target groups attached to HTTPS listeners."
  type = object({
    private_subnets = set(string)
    security_groups = object({ api = string, worker = string, migrate = string, web = string })
    target_groups   = object({ api = string, web = string })
  })
  validation {
    condition     = length(var.network.private_subnets) >= 2
    error_message = "Supply at least two private subnets in separate availability zones."
  }
}

variable "api_origin" {
  type = string
  validation {
    condition     = can(regex("^https://[a-zA-Z0-9.-]+(:[0-9]+)?$", var.api_origin))
    error_message = "Use an HTTPS API origin without path or trailing slash."
  }
}

variable "web_origin" {
  type = string
  validation {
    condition     = can(regex("^https://[a-zA-Z0-9.-]+(:[0-9]+)?$", var.web_origin))
    error_message = "Use the public HTTPS website origin without a trailing slash."
  }
}

variable "parameters" {
  description = "Existing SSM SecureString parameter names, including slash prefixes. Supply no secret values."
  type = object({
    database_url                  = string
    migration_database_url        = string
    valkey_url                    = string
    braintree_sandbox_merchant_id = string
    braintree_sandbox_public_key  = string
    braintree_sandbox_private_key = string
  })
  validation {
    condition     = alltrue([for path in var.parameters : can(regex("^/[A-Za-z0-9._/-]+$", path))])
    error_message = "Parameter paths must start with a slash and cannot include wildcards."
  }
  validation {
    condition     = var.parameters.database_url != var.parameters.migration_database_url
    error_message = "Application and migration tasks must reference separate database parameters."
  }
}

variable "email_from" {
  type        = string
  description = "Exact SES From address."
}

variable "ses_identity" {
  type        = string
  description = "Verified SES domain or email identity."
  validation {
    condition     = can(regex("^[A-Za-z0-9@.+_-]+$", var.ses_identity))
    error_message = "Use a specific verified SES identity."
  }
}

variable "alarm_topic_arn" {
  type        = string
  description = "Existing regional SNS topic allowing CloudWatch alarm publication."
}
