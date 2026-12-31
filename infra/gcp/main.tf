# WorkBot on Google Cloud (Day 35, docs/infrastructure.md): a network,
# Cloud SQL on a private address, Secret Manager, the image registry, the
# web and realtime services from one module, and a load balancer that
# serves /realtime on the app's host. Staging and production are the same
# root with different variables (staging.tfvars, production.tfvars), each
# with its state under its own prefix in one bucket, the one thing made by
# hand before Terraform runs:
#
#   terraform init -backend-config=bucket=<state bucket> -backend-config=prefix=workbot/staging
#   terraform plan -var-file=staging.tfvars -var=billing_account=<id> -var=alert_email=<address>
#
# From an empty project, the whole sequence is in docs/infrastructure.md.
#
# No API key passes through Terraform: it makes their secrets empty, and
# the account owner adds each value outside it. The database password is
# ephemeral, written through write-only arguments, so no plan and no state
# holds it.
#
# Day 36: each environment has a KMS key of its own, rotated every 90
# days, which encrypts the database and every secret, and the reads of
# both are logged. A tenant that needs its stack apart, as Harbor Dental
# does, is the same root with tenant set, in a project of its own
# (harbor-dental.tfvars).

terraform {
  required_version = ">= 1.11"
  required_providers {
    google      = { source = "hashicorp/google", version = "~> 8.12" }
    google-beta = { source = "hashicorp/google-beta", version = "~> 8.12" }
    random      = { source = "hashicorp/random", version = "~> 3.9" }
  }
  backend "gcs" {}
}

provider "google" {
  project = var.project
  region  = var.region
  # The budget's API and others are billed to this project's quota, not
  # the signed-in user's, which an empty project's owner may lack.
  user_project_override = true
  billing_project       = var.project
}

provider "google-beta" {
  project = var.project
  region  = var.region
}

locals {
  # What differs between the environments, and nothing else.
  settings = {
    staging = {
      db_tier             = "db-custom-1-3840"
      availability        = "ZONAL"
      deletion_protection = false
      web_min             = 0
      web_max             = 4
      monthly_budget      = 100
    }
    production = {
      db_tier             = "db-custom-2-7680"
      availability        = "REGIONAL"
      deletion_protection = true
      web_min             = 1
      web_max             = 20
      # Day 34's estimate for Google Cloud at 1,000 users is $294 a month.
      monthly_budget = 400
    }
  }
  env = local.settings[var.environment]
  # The shared deployment is workbot-<environment>; a tenant's stack is
  # named for its tenant, in its own project.
  name   = var.tenant == "" ? "workbot-${var.environment}" : "${var.tenant}-${var.environment}"
  labels = { app = "workbot", env = var.environment, tier = "app", tenant = var.tenant == "" ? "shared" : var.tenant }
  # The secrets the services read; Terraform makes them empty, except the
  # database's address, which it writes itself.
  api_secrets = [
    "anthropic-api-key",
    "realtime-secret",
    "inngest-event-key",
    "inngest-signing-key",
    # The key that seals a person's integration tokens (Day 30), a secret
    # under the environment's key like the rest.
    "secrets-key",
  ]
}

# The environment's key: it never leaves KMS, and encrypts the keys that
# encrypt the data, envelope encryption, for the database and every
# secret. A key can't be deleted, only its versions destroyed, so a
# rotation keeps the old versions to decrypt what they encrypted.
resource "google_kms_key_ring" "this" {
  depends_on = [google_project_service.api]
  name       = local.name
  location   = var.region
}

resource "google_kms_crypto_key" "data" {
  name            = "${local.name}-data"
  key_ring        = google_kms_key_ring.this.id
  purpose         = "ENCRYPT_DECRYPT"
  rotation_period = "7776000s" # 90 days
  labels          = local.labels
}

# Cloud SQL and Secret Manager encrypt with the key as their own service
# agents, which exist once asked for.
resource "google_project_service_identity" "agent" {
  depends_on = [google_project_service.api]
  provider   = google-beta
  for_each   = toset(["sqladmin.googleapis.com", "secretmanager.googleapis.com"])
  service    = each.value
}

resource "google_kms_crypto_key_iam_member" "agent" {
  for_each      = google_project_service_identity.agent
  crypto_key_id = google_kms_crypto_key.data.id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:${each.value.email}"
}

# Who read which secret, and who used the key, and when: data-access logs
# are off by default, so both services' are turned on.
resource "google_project_iam_audit_config" "reads" {
  depends_on = [google_project_service.api]
  for_each   = toset(["secretmanager.googleapis.com", "cloudkms.googleapis.com"])
  project    = var.project
  service    = each.value
  audit_log_config {
    log_type = "ADMIN_READ"
  }
  audit_log_config {
    log_type = "DATA_READ"
  }
  audit_log_config {
    log_type = "DATA_WRITE"
  }
}

# The network, and a private range for Cloud SQL.
resource "google_compute_network" "this" {
  depends_on              = [google_project_service.api]
  name                    = local.name
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "this" {
  name          = local.name
  network       = google_compute_network.this.id
  region        = var.region
  ip_cidr_range = "10.10.0.0/24"
  # Google's APIs, such as Secret Manager and KMS, on Google's own network:
  # its counterpart of a VPC endpoint, so those calls never cross the
  # internet.
  private_ip_google_access = true
}

resource "google_compute_global_address" "sql" {
  name          = "${local.name}-sql"
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = 16
  network       = google_compute_network.this.id
}

resource "google_service_networking_connection" "sql" {
  network                 = google_compute_network.this.id
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.sql.name]
}

# Postgres, with no public address; a standby and deletion protection in
# production alone.
resource "google_sql_database_instance" "this" {
  name                = local.name
  database_version    = "POSTGRES_17"
  region              = var.region
  deletion_protection = local.env.deletion_protection
  # Cloud SQL takes its key only when an instance is made, so an
  # environment made before Day 36 sets database_key = false until it moves
  # to a new instance under the key (docs/isolation.md).
  encryption_key_name = var.database_key ? google_kms_crypto_key.data.id : null
  depends_on          = [google_service_networking_connection.sql, google_kms_crypto_key_iam_member.agent]

  settings {
    edition                     = "ENTERPRISE"
    tier                        = local.env.db_tier
    availability_type           = local.env.availability
    deletion_protection_enabled = local.env.deletion_protection
    user_labels                 = local.labels

    ip_configuration {
      ipv4_enabled    = false
      private_network = google_compute_network.this.id
    }

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
      start_time                     = "03:00"
    }
  }
}

resource "google_sql_database" "workbot" {
  name     = "workbot"
  instance = google_sql_database_instance.this.name
}

# The password exists only during a run: written through password_wo and
# secret_data_wo, never stored. Bump db_password_version to rotate it.
ephemeral "random_password" "db" {
  length  = 32
  special = false
}

resource "google_sql_user" "workbot" {
  name                = "workbot"
  instance            = google_sql_database_instance.this.name
  password_wo         = ephemeral.random_password.db.result
  password_wo_version = var.db_password_version
}

resource "google_secret_manager_secret" "database_url" {
  secret_id = "${local.name}-database-url"
  labels    = local.labels
  # In the environment's region alone, under its key.
  replication {
    user_managed {
      replicas {
        location = var.region
        customer_managed_encryption {
          kms_key_name = google_kms_crypto_key.data.id
        }
      }
    }
  }
  depends_on = [google_project_service.api, google_kms_crypto_key_iam_member.agent]
}

resource "google_secret_manager_secret_version" "database_url" {
  secret                 = google_secret_manager_secret.database_url.id
  secret_data_wo         = "postgres://workbot:${ephemeral.random_password.db.result}@${google_sql_database_instance.this.private_ip_address}:5432/workbot"
  secret_data_wo_version = var.db_password_version
}

# The API keys' secrets, made empty: their values never pass through
# Terraform.
resource "google_secret_manager_secret" "api" {
  for_each  = toset(local.api_secrets)
  secret_id = "${local.name}-${each.value}"
  labels    = local.labels
  # In the environment's region alone, under its key.
  replication {
    user_managed {
      replicas {
        location = var.region
        customer_managed_encryption {
          kms_key_name = google_kms_crypto_key.data.id
        }
      }
    }
  }
  depends_on = [google_project_service.api, google_kms_crypto_key_iam_member.agent]
}

# Each API secret starts with a placeholder version, as Cloud Run resolves
# a secret's latest version when a revision starts, and the placeholder
# image ignores it. The account owner adds the real value as a later
# version, which becomes latest; Terraform never writes this one again.
resource "google_secret_manager_secret_version" "placeholder" {
  for_each               = google_secret_manager_secret.api
  secret                 = each.value.id
  secret_data_wo         = "unset"
  secret_data_wo_version = 1
}

# One identity for the services: it reads their secrets and nothing else.
resource "google_service_account" "run" {
  depends_on   = [google_project_service.api]
  account_id   = "${local.name}-run"
  display_name = "WorkBot ${var.environment} services"
}

resource "google_secret_manager_secret_iam_member" "read" {
  for_each  = merge({ "database-url" = google_secret_manager_secret.database_url.id }, { for name, secret in google_secret_manager_secret.api : name => secret.id })
  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_artifact_registry_repository" "images" {
  depends_on    = [google_project_service.api]
  repository_id = local.name
  location      = var.region
  format        = "DOCKER"
  labels        = local.labels
}

locals {
  secret_env = {
    DATABASE_URL        = google_secret_manager_secret.database_url.secret_id
    REALTIME_SECRET     = google_secret_manager_secret.api["realtime-secret"].secret_id
    INNGEST_EVENT_KEY   = google_secret_manager_secret.api["inngest-event-key"].secret_id
    INNGEST_SIGNING_KEY = google_secret_manager_secret.api["inngest-signing-key"].secret_id
  }
}

module "web" {
  source = "../modules/cloud-run-service"
  # A revision starts only once every secret it reads has a version and
  # the services' identity may read it.
  depends_on = [
    google_project_service.api,
    google_secret_manager_secret_version.database_url,
    google_secret_manager_secret_version.placeholder,
    google_secret_manager_secret_iam_member.read,
  ]
  name                = "${local.name}-web"
  project             = var.project
  region              = var.region
  service_account     = google_service_account.run.email
  network             = google_compute_network.this.id
  subnet              = google_compute_subnetwork.this.id
  port                = 3000
  cpu                 = "1"
  memory              = "1Gi"
  min_instances       = local.env.web_min
  max_instances       = local.env.web_max
  health_path         = "/api/health"
  labels              = local.labels
  deletion_protection = local.env.deletion_protection
  env = {
    APP_ENV      = "production"
    APP_URL      = "https://${var.domain}"
    REALTIME_URL = "wss://${var.domain}/realtime"
  }
  secrets = merge(local.secret_env, {
    SECRETS_KEY       = google_secret_manager_secret.api["secrets-key"].secret_id
    ANTHROPIC_API_KEY = google_secret_manager_secret.api["anthropic-api-key"].secret_id
  })
}

module "realtime" {
  source = "../modules/cloud-run-service"
  # A revision starts only once every secret it reads has a version and
  # the services' identity may read it.
  depends_on = [
    google_project_service.api,
    google_secret_manager_secret_version.database_url,
    google_secret_manager_secret_version.placeholder,
    google_secret_manager_secret_iam_member.read,
  ]
  name                = "${local.name}-realtime"
  project             = var.project
  region              = var.region
  service_account     = google_service_account.run.email
  network             = google_compute_network.this.id
  subnet              = google_compute_subnetwork.this.id
  port                = 3301
  cpu                 = "1"
  memory              = "512Mi"
  min_instances       = 2
  max_instances       = 4
  cpu_idle            = false
  session_affinity    = true
  timeout_seconds     = 3600
  labels              = local.labels
  deletion_protection = local.env.deletion_protection
  env                 = { APP_ENV = "production" }
  secrets = {
    DATABASE_URL    = local.secret_env.DATABASE_URL
    REALTIME_SECRET = local.secret_env.REALTIME_SECRET
  }
}

# The load balancer: the app's host, with /realtime on the realtime
# service, so the session cookie reaches both with no wider domain.
resource "google_compute_region_network_endpoint_group" "service" {
  for_each              = { web = module.web.name, realtime = module.realtime.name }
  name                  = "${local.name}-${each.key}"
  region                = var.region
  network_endpoint_type = "SERVERLESS"
  cloud_run {
    service = each.value
  }
}

resource "google_compute_backend_service" "service" {
  for_each              = google_compute_region_network_endpoint_group.service
  name                  = "${local.name}-${each.key}"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTPS"
  backend {
    group = each.value.id
  }
}

resource "google_compute_url_map" "this" {
  name            = local.name
  default_service = google_compute_backend_service.service["web"].id

  host_rule {
    hosts        = [var.domain]
    path_matcher = "app"
  }

  path_matcher {
    name            = "app"
    default_service = google_compute_backend_service.service["web"].id
    path_rule {
      paths   = ["/realtime", "/realtime/*"]
      service = google_compute_backend_service.service["realtime"].id
    }
  }
}

resource "google_compute_managed_ssl_certificate" "this" {
  depends_on = [google_project_service.api]
  name       = local.name
  managed {
    domains = [var.domain]
  }
}

resource "google_compute_target_https_proxy" "this" {
  name             = local.name
  url_map          = google_compute_url_map.this.id
  ssl_certificates = [google_compute_managed_ssl_certificate.this.id]
}

resource "google_compute_global_address" "lb" {
  depends_on = [google_project_service.api]
  name       = "${local.name}-lb"
}

resource "google_compute_global_forwarding_rule" "https" {
  name                  = local.name
  target                = google_compute_target_https_proxy.this.id
  ip_address            = google_compute_global_address.lb.address
  port_range            = "443"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  labels                = local.labels
}
