# One Cloud Run service (Day 35): WorkBot's web tier and its realtime
# server both come from here, with different variables. A service starts on
# Google's placeholder image, and Terraform ignores the image and the
# command after that: a first apply needs no image in the registry, and
# releases (infra/gcp/release.sh) own what runs.

terraform {
  required_providers {
    google = { source = "hashicorp/google", version = "~> 8.12" }
  }
}

variable "name" { type = string }
variable "project" { type = string }
variable "region" { type = string }
variable "service_account" { type = string }
variable "network" { type = string }
variable "subnet" { type = string }
variable "port" { type = number }
variable "cpu" { type = string }
variable "memory" { type = string }
variable "min_instances" { type = number }
variable "max_instances" { type = number }

variable "concurrency" {
  type    = number
  default = 80
}

variable "timeout_seconds" {
  type    = number
  default = 300
}

# Whether CPU is throttled between requests. The realtime server keeps it,
# as its sockets ping every 30 s.
variable "cpu_idle" {
  type    = bool
  default = true
}

variable "session_affinity" {
  type    = bool
  default = false
}

# Plain settings, and secrets by name: the environment variable and the
# Secret Manager secret it reads, at its latest version.
variable "env" {
  type    = map(string)
  default = {}
}

variable "secrets" {
  type    = map(string)
  default = {}
}

# The path the startup probe asks, or none for a TCP probe, as the
# realtime server answers HTTP only with an upgrade.
variable "health_path" {
  type    = string
  default = null
}

variable "labels" {
  type    = map(string)
  default = {}
}

variable "deletion_protection" {
  type    = bool
  default = false
}

resource "google_cloud_run_v2_service" "this" {
  name                = var.name
  project             = var.project
  location            = var.region
  labels              = var.labels
  deletion_protection = var.deletion_protection
  # Only the load balancer reaches it.
  ingress = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"

  template {
    service_account                  = var.service_account
    max_instance_request_concurrency = var.concurrency
    timeout                          = "${var.timeout_seconds}s"
    session_affinity                 = var.session_affinity
    labels                           = var.labels

    scaling {
      min_instance_count = var.min_instances
      max_instance_count = var.max_instances
    }

    # Direct VPC egress, to Cloud SQL's private address.
    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"
      network_interfaces {
        network    = var.network
        subnetwork = var.subnet
      }
    }

    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello"

      ports {
        container_port = var.port
      }

      resources {
        limits   = { cpu = var.cpu, memory = var.memory }
        cpu_idle = var.cpu_idle
      }

      dynamic "env" {
        for_each = var.env
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.secrets
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }

      startup_probe {
        dynamic "http_get" {
          for_each = var.health_path == null ? [] : [var.health_path]
          content {
            path = http_get.value
          }
        }
        dynamic "tcp_socket" {
          for_each = var.health_path == null ? [var.port] : []
          content {
            port = tcp_socket.value
          }
        }
        failure_threshold = 10
        period_seconds    = 3
      }
    }
  }

  lifecycle {
    # Releases set the image and the command; Terraform keeps the rest.
    ignore_changes = [
      template[0].containers[0].image,
      template[0].containers[0].command,
      template[0].containers[0].args,
      client,
      client_version,
    ]
  }
}

# The load balancer serves it to everyone; the service takes no other
# traffic.
resource "google_cloud_run_v2_service_iam_member" "public" {
  project  = var.project
  location = var.region
  name     = google_cloud_run_v2_service.this.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

output "name" {
  value = google_cloud_run_v2_service.this.name
}

output "settings" {
  value = {
    min_instances = var.min_instances
    max_instances = var.max_instances
    cpu_idle      = var.cpu_idle
  }
}
