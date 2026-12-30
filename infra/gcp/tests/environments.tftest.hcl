# Plans both environments against mocked providers, so nothing is created
# or billed, and asserts their differences (Day 35): only production has a
# standby and deletion protection, neither database has a public address,
# and the password is in no plan.

mock_provider "google" {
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
  mock_resource "google_service_account" {
    defaults = {
      email = "workbot-run@p.iam.gserviceaccount.com"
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
