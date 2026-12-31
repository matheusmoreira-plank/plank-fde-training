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

variable "tenant" {
  type        = string
  default     = ""
  description = "A customer whose stack stands apart, such as harbor-dental; empty for the shared deployment"
  validation {
    condition     = can(regex("^([a-z][a-z-]{0,13})?$", var.tenant))
    error_message = "A tenant is up to 14 lowercase letters and hyphens, so its names fit Google Cloud's limits."
  }
}
