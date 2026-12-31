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

run "unknown_environment_refused" {
  command = plan

  variables {
    project     = "workbot-qa"
    environment = "qa"
    domain      = "qa.workbot.example"
  }

  expect_failures = [var.environment]
}
