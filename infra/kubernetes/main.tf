# The cluster's platform for WorkBot (Day 35): the Gateway API's resource
# types, Traefik to serve them, KEDA to scale on the queue, the namespace,
# and the keys' Secret. The app on top is the Helm chart in infra/chart,
# released by infra/release.sh, so the platform and the app change on
# their own schedules. Its state lives in Postgres outside the cluster,
# locked:
#
#   terraform init -backend-config="conn_str=postgres://localhost/workbot_tfstate?sslmode=disable"
#
# The keys arrive as ephemeral variables and are written through
# write-only arguments, so no plan and no state holds them.

terraform {
  required_version = ">= 1.11"
  required_providers {
    kubernetes = { source = "hashicorp/kubernetes", version = "~> 3.6" }
    helm       = { source = "hashicorp/helm", version = "~> 3.3" }
    random     = { source = "hashicorp/random", version = "~> 3.9" }
  }
  backend "pg" {}
}

variable "kube_context" {
  type    = string
  default = "kind-workbot"
}

variable "namespace" {
  type    = string
  default = "workbot"
}

variable "gateway_api_version" {
  type    = string
  default = "v1.7.0"
}

# The keys, ephemeral: Terraform uses them during a run and never stores
# them. Bump keys_revision to write new values.
variable "anthropic_api_key" {
  type      = string
  ephemeral = true
  sensitive = true
}

variable "keys_revision" {
  type    = number
  default = 1
}

variable "database_revision" {
  type        = number
  default     = 1
  description = "Bump only with the database's password changed to match"
}

provider "kubernetes" {
  config_path    = "~/.kube/config"
  config_context = var.kube_context
}

provider "helm" {
  kubernetes = {
    config_path    = "~/.kube/config"
    config_context = var.kube_context
  }
}

# The Gateway API's resource types are too large for a Helm release, which
# Helm keeps in one Secret of at most 1 MiB, so the project's manifest is
# applied directly.
resource "terraform_data" "gateway_api" {
  # A new version replaces it, as a provisioner runs only on create.
  triggers_replace = var.gateway_api_version
  provisioner "local-exec" {
    command = "kubectl --context ${var.kube_context} apply --server-side -f https://github.com/kubernetes-sigs/gateway-api/releases/download/${var.gateway_api_version}/standard-install.yaml"
  }
}

# Traefik serves the Gateway API on its plain HTTP entry point, 8000,
# reached on the node's port 30080, which kind maps to the host's 8080.
resource "helm_release" "traefik" {
  name             = "traefik"
  repository       = "https://traefik.github.io/charts"
  chart            = "traefik"
  namespace        = "traefik"
  create_namespace = true
  depends_on       = [terraform_data.gateway_api]
  values = [yamlencode({
    providers = {
      kubernetesGateway = { enabled = true }
      kubernetesIngress = { enabled = false }
    }
    # The chart makes a GatewayClass only with a Gateway of its own; the
    # app's chart brings its Gateway, so the class is made below.
    gateway = { enabled = false }
    service = { spec = { type = "NodePort" } }
    ports = {
      web       = { port = 8000, nodePort = 30080 }
      websecure = { expose = { default = false } }
    }
  })]
}

resource "terraform_data" "gateway_class" {
  depends_on = [helm_release.traefik]
  provisioner "local-exec" {
    command = <<-EOT
      kubectl --context ${var.kube_context} apply -f - <<'YAML'
      apiVersion: gateway.networking.k8s.io/v1
      kind: GatewayClass
      metadata:
        name: traefik
      spec:
        controllerName: traefik.io/gateway-controller
      YAML
    EOT
  }
}

resource "helm_release" "keda" {
  name             = "keda"
  repository       = "https://kedacore.github.io/charts"
  chart            = "keda"
  namespace        = "keda"
  create_namespace = true
}

resource "kubernetes_namespace_v1" "workbot" {
  metadata {
    name = var.namespace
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

resource "kubernetes_secret_v1" "keys" {
  metadata {
    name      = "workbot-keys"
    namespace = kubernetes_namespace_v1.workbot.metadata[0].name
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
    namespace = kubernetes_namespace_v1.workbot.metadata[0].name
  }
  data_wo = {
    POSTGRES_PASSWORD = ephemeral.random_password.postgres.result
  }
  data_wo_revision = var.database_revision
}

output "namespace" {
  value = kubernetes_namespace_v1.workbot.metadata[0].name
}
