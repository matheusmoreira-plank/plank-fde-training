# One tenant's namespace on the cluster (Day 36): its own Secrets and, from
# the chart, its own Postgres, behind a network policy. A namespace alone
# keeps nothing apart, as every pod can reach every other until a policy
# says otherwise, so the policy admits traffic only from the namespace
# itself, the gateway, and KEDA, which reads the queue.

terraform {
  required_providers {
    kubernetes = { source = "hashicorp/kubernetes" }
    random     = { source = "hashicorp/random" }
  }
}

variable "name" {
  type = string
}

variable "anthropic_api_key" {
  type      = string
  ephemeral = true
  sensitive = true
}

variable "keys_revision" {
  type = number
}

variable "database_revision" {
  type = number
}

resource "kubernetes_namespace_v1" "this" {
  metadata {
    name   = var.name
    labels = { "workbot.dev/tenant" = var.name }
  }
}

ephemeral "random_password" "postgres" {
  length  = 32
  special = false
}

ephemeral "random_password" "realtime" {
  length  = 32
  special = false
}

ephemeral "random_bytes" "inngest_event" {
  length = 32
}

ephemeral "random_bytes" "inngest_signing" {
  length = 32
}

# The keys, written through write-only arguments, so no plan and no state
# holds them. Bump keys_revision to write new values.
resource "kubernetes_secret_v1" "keys" {
  metadata {
    name      = "workbot-keys"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  data_wo = {
    ANTHROPIC_API_KEY   = var.anthropic_api_key
    REALTIME_SECRET     = ephemeral.random_password.realtime.result
    INNGEST_EVENT_KEY   = ephemeral.random_bytes.inngest_event.hex
    INNGEST_SIGNING_KEY = ephemeral.random_bytes.inngest_signing.hex
  }
  data_wo_revision = var.keys_revision
}

# The chart's own Postgres's password, apart from the keys: Postgres applies
# it only when it makes its data directory, so a new one needs the
# database's password changed with it, or its volume made anew.
resource "kubernetes_secret_v1" "database" {
  metadata {
    name      = "workbot-database"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  data_wo = {
    POSTGRES_PASSWORD = ephemeral.random_password.postgres.result
  }
  data_wo_revision = var.database_revision
}

resource "kubernetes_network_policy_v1" "ingress" {
  metadata {
    name      = "ingress-from-own-gateway-and-keda"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    pod_selector {}
    policy_types = ["Ingress"]
    ingress {
      from {
        pod_selector {}
      }
      from {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = "traefik" }
        }
      }
      from {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = "keda" }
        }
      }
    }
  }
}

output "namespace" {
  value = kubernetes_namespace_v1.this.metadata[0].name
}
