# Plans both environments against mocked providers, so nothing is created
# or billed, and asserts their differences (Day 35): only production has a
# standby and deletion protection, neither database has a public address,
# and the password is in no plan. Day 36 adds the keys: each environment's
# own, rotated every 90 days, encrypting the database and every secret,
# with every read of either logged, and Harbor Dental's stack apart.

mock_provider "google" {
  # The mocked values, such as the key's id, apply at plan too, so the plan
  # can show the database and the secrets under the key.
  override_during = plan

  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
  mock_resource "google_monitoring_notification_channel" {
    defaults = {
      id = "projects/p/notificationChannels/1"
    }
  }

  mock_resource "google_sql_database_instance" {
    defaults = {
      private_ip_address = "10.20.0.3"
    }
  }
  mock_resource "google_compute_network" {
    defaults = {
      id = "projects/p/global/networks/workbot"
    }
  }
  mock_resource "google_compute_subnetwork" {
    defaults = {
      id = "projects/p/regions/us-central1/subnetworks/workbot"
    }
  }
  mock_resource "google_kms_crypto_key" {
    defaults = {
      id = "projects/p/locations/us-central1/keyRings/workbot/cryptoKeys/data"
    }
  }
  mock_resource "google_service_account" {
    defaults = {
      email = "workbot-run@p.iam.gserviceaccount.com"
    }
  }
}

mock_provider "google-beta" {
  mock_resource "google_project_service_identity" {
    defaults = {
      email = "service-1@gcp-sa-agent.iam.gserviceaccount.com"
    }
  }
}

mock_provider "random" {}

# What every run shares: the billing account and the on-call address.
variables {
  billing_account = "000000-000000-000000"
  alert_email     = "on-call@workbot.example"
}

run "staging" {
  command = plan

  variables {
    project     = "workbot-staging"
    environment = "staging"
    domain      = "staging.workbot.example"
  }

  assert {
    condition     = google_sql_database_instance.this.settings[0].availability_type == "ZONAL"
    error_message = "Staging has no standby."
  }

  assert {
    condition     = google_sql_database_instance.this.deletion_protection == false
    error_message = "Staging can be destroyed and recreated."
  }

  assert {
    condition     = google_sql_database_instance.this.settings[0].ip_configuration[0].ipv4_enabled == false
    error_message = "The database has no public address."
  }

  assert {
    condition     = google_sql_user.workbot.password == null
    error_message = "The password is in no plan: it is write-only."
  }

  assert {
    condition     = module.web.settings.min_instances == 0
    error_message = "Staging's web tier scales to zero."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.health.http_check[0].path == "/api/health" && google_monitoring_uptime_check_config.health.monitored_resource[0].labels.host == var.domain
    error_message = "An uptime check reads /api/health on the app's host."
  }

  assert {
    condition     = length(google_monitoring_alert_policy.down.notification_channels) == 1
    error_message = "A failing check alerts the on-call address."
  }

  assert {
    condition     = [for rule in google_billing_budget.monthly.threshold_rules : rule.threshold_percent] == [0.5, 0.9, 1.0]
    error_message = "The budget alerts at 50, 90 and 100%."
  }

  assert {
    condition     = google_billing_budget.monthly.amount[0].specified_amount[0].units == "100"
    error_message = "Staging's budget is $100 a month by default."
  }

  assert {
    condition     = google_compute_subnetwork.this.private_ip_google_access == true
    error_message = "Google's APIs are reached on Google's network, not the internet."
  }

  assert {
    condition     = google_kms_crypto_key.data.rotation_period == "7776000s"
    error_message = "The environment's key rotates every 90 days."
  }

  assert {
    condition     = google_sql_database_instance.this.encryption_key_name == google_kms_crypto_key.data.id
    error_message = "The database is encrypted under the environment's key."
  }

  assert {
    condition = alltrue([
      for secret in concat([google_secret_manager_secret.database_url], values(google_secret_manager_secret.api)) :
      secret.replication[0].user_managed[0].replicas[0].customer_managed_encryption[0].kms_key_name == google_kms_crypto_key.data.id
    ])
    error_message = "Every secret is encrypted under the environment's key."
  }

  assert {
    condition = alltrue([
      for service in ["secretmanager.googleapis.com", "cloudkms.googleapis.com"] :
      contains([for log in google_project_iam_audit_config.reads[service].audit_log_config : log.log_type], "DATA_READ")
    ])
    error_message = "Every read of a secret, and every use of the key, is logged."
  }
}

run "production" {
  command = plan

  variables {
    project     = "workbot-production"
    environment = "production"
    domain      = "workbot.example"
  }

  assert {
    condition     = google_sql_database_instance.this.settings[0].availability_type == "REGIONAL"
    error_message = "Production has a standby."
  }

  assert {
    condition     = google_sql_database_instance.this.deletion_protection == true
    error_message = "Production is protected from deletion."
  }

  assert {
    condition     = google_sql_database_instance.this.settings[0].ip_configuration[0].ipv4_enabled == false
    error_message = "The database has no public address."
  }

  assert {
    condition     = google_sql_user.workbot.password == null
    error_message = "The password is in no plan: it is write-only."
  }

  assert {
    condition     = module.web.settings.min_instances == 1 && module.realtime.settings.cpu_idle == false
    error_message = "Production keeps a web instance warm, and the realtime server's CPU allocated."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.health.http_check[0].path == "/api/health" && google_monitoring_uptime_check_config.health.monitored_resource[0].labels.host == var.domain
    error_message = "An uptime check reads /api/health on the app's host."
  }

  assert {
    condition     = length(google_monitoring_alert_policy.down.notification_channels) == 1
    error_message = "A failing check alerts the on-call address."
  }

  assert {
    condition     = [for rule in google_billing_budget.monthly.threshold_rules : rule.threshold_percent] == [0.5, 0.9, 1.0]
    error_message = "The budget alerts at 50, 90 and 100%."
  }

  assert {
    condition     = google_billing_budget.monthly.amount[0].specified_amount[0].units == "400"
    error_message = "Production's budget is $400 a month by default."
  }

  assert {
    condition     = google_compute_subnetwork.this.private_ip_google_access == true
    error_message = "Google's APIs are reached on Google's network, not the internet."
  }

  assert {
    condition     = google_kms_crypto_key.data.rotation_period == "7776000s"
    error_message = "The environment's key rotates every 90 days."
  }

  assert {
    condition     = google_sql_database_instance.this.encryption_key_name == google_kms_crypto_key.data.id
    error_message = "The database is encrypted under the environment's key."
  }

  assert {
    condition = alltrue([
      for secret in concat([google_secret_manager_secret.database_url], values(google_secret_manager_secret.api)) :
      secret.replication[0].user_managed[0].replicas[0].customer_managed_encryption[0].kms_key_name == google_kms_crypto_key.data.id
    ])
    error_message = "Every secret is encrypted under the environment's key."
  }

  assert {
    condition = alltrue([
      for service in ["secretmanager.googleapis.com", "cloudkms.googleapis.com"] :
      contains([for log in google_project_iam_audit_config.reads[service].audit_log_config : log.log_type], "DATA_READ")
    ])
    error_message = "Every read of a secret, and every use of the key, is logged."
  }
}

run "harbor_dental" {
  command = plan

  variables {
    project     = "harbor-dental-workbot"
    environment = "production"
    tenant      = "harbor-dental"
    domain      = "workbot.harbordental.example"
    # Finance sets Harbor's own figure.
    monthly_budget = 650
  }

  assert {
    condition     = google_billing_budget.monthly.amount[0].specified_amount[0].units == "650"
    error_message = "Finance's figure replaces the environment's default."
  }

  assert {
    condition     = google_sql_database_instance.this.name == "harbor-dental-production" && google_kms_crypto_key.data.name == "harbor-dental-production-data"
    error_message = "Harbor Dental's database and key are its own, named for it."
  }

  assert {
    condition     = google_sql_database_instance.this.deletion_protection == true && google_sql_database_instance.this.settings[0].ip_configuration[0].ipv4_enabled == false
    error_message = "Harbor Dental's database is production's: protected, with no public address."
  }

  assert {
    condition     = google_sql_database_instance.this.encryption_key_name == google_kms_crypto_key.data.id
    error_message = "Harbor Dental's database is encrypted under its own key."
  }

  assert {
    condition     = google_service_account.run.account_id == "harbor-dental-production-run"
    error_message = "Harbor Dental's services run as an identity of their own."
  }
}

run "apis_enabled_first" {
  command = plan

  variables {
    project     = "workbot-staging"
    environment = "staging"
    domain      = "staging.workbot.example"
  }

  assert {
    condition = alltrue([
      for api in ["sqladmin.googleapis.com", "cloudkms.googleapis.com", "secretmanager.googleapis.com", "run.googleapis.com", "billingbudgets.googleapis.com", "monitoring.googleapis.com"] :
      contains(keys(google_project_service.api), api)
    ])
    error_message = "An empty project gets every API the stack uses, from Terraform."
  }
}

run "unknown_environment_refused" {
  command = plan

  variables {
    project     = "workbot-qa"
    environment = "qa"
    domain      = "qa.workbot.example"
  }

  expect_failures = [var.environment]
}
