variable "project" {
  type        = string
  description = "The Google Cloud project, one per environment"
}

variable "region" {
  type    = string
  default = "us-central1"
}

variable "environment" {
  type = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "The environment is staging or production."
  }
}

variable "domain" {
  type        = string
  description = "The app's host, such as workbot.example.com, which serves /realtime too"
}

variable "db_password_version" {
  type        = number
  default     = 1
  description = "Bump to rotate the database password"
}

variable "database_key" {
  type        = bool
  default     = true
  description = "Encrypt the database under the environment's key; false only for an instance made before Day 36, until it moves"
}

variable "tenant" {
  type        = string
  default     = ""
  description = "A customer whose stack stands apart, such as harbor-dental; empty for the shared deployment"
  validation {
    condition     = can(regex("^([a-z][a-z-]{0,13})?$", var.tenant))
    error_message = "A tenant is up to 14 lowercase letters and hyphens, so its names fit Google Cloud's limits."
  }
}

variable "billing_account" {
  type        = string
  description = "The billing account the project's budget is set on, such as 012345-6789AB-CDEF01"
}

variable "alert_email" {
  type        = string
  description = "Where the uptime and budget alerts go: the on-call engineer's address or list"
}

variable "monthly_budget" {
  type        = number
  default     = null
  description = "The project's monthly budget in US dollars, set by finance; without it, the environment's default (staging $100, production $400)"
}
