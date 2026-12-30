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
