# What tells a person the deployment is down or costing too much (Day 37,
# docs/release-checklist.md): an uptime check on /api/health through the
# load balancer, alerting when it fails from 2 regions or more, and a
# monthly budget for the project, alerting at 50, 90 and 100%. Both reach
# the on-call address. The app's own watch alerts on its model calls
# (src/lib/alerts.ts); these cover what it can't see, as the app being down
# and the cloud's own bill.

data "google_project" "this" {}

resource "google_monitoring_notification_channel" "on_call" {
  depends_on   = [google_project_service.api]
  display_name = "${local.name} on call"
  type         = "email"
  labels       = { email_address = var.alert_email }
}

resource "google_monitoring_uptime_check_config" "health" {
  depends_on   = [google_project_service.api]
  display_name = "${local.name} health"
  period       = "60s"
  timeout      = "10s"

  http_check {
    path         = "/api/health"
    port         = 443
    use_ssl      = true
    validate_ssl = true
    accepted_response_status_codes {
      status_class = "STATUS_CLASS_2XX"
    }
  }

  # A 200 that says the database is down is a failure too.
  content_matchers {
    content = "\"status\":\"ok\""
  }

  monitored_resource {
    type   = "uptime_url"
    labels = { project_id = var.project, host = var.domain }
  }
}

resource "google_monitoring_alert_policy" "down" {
  display_name          = "${local.name} is down"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.on_call.id]

  conditions {
    display_name = "/api/health fails from 2 regions or more"
    condition_threshold {
      filter          = "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND metric.label.check_id=\"${google_monitoring_uptime_check_config.health.uptime_check_id}\" AND resource.type=\"uptime_url\""
      comparison      = "COMPARISON_GT"
      threshold_value = 1
      duration        = "120s"
      aggregations {
        alignment_period     = "1200s"
        per_series_aligner   = "ALIGN_NEXT_OLDER"
        cross_series_reducer = "REDUCE_COUNT_FALSE"
        group_by_fields      = ["resource.label.*"]
      }
      trigger {
        count = 1
      }
    }
  }
}

# The project's monthly budget, from finance (monthly_budget): an alert at
# half, at 90% and at the whole, to the on-call address and the billing
# account's own admins. A budget alerts; it never stops a service.
resource "google_billing_budget" "monthly" {
  depends_on      = [google_project_service.api]
  billing_account = var.billing_account
  display_name    = "${local.name} monthly"

  budget_filter {
    projects = ["projects/${data.google_project.this.number}"]
  }

  amount {
    specified_amount {
      currency_code = "USD"
      units         = tostring(coalesce(var.monthly_budget, local.env.monthly_budget))
    }
  }

  threshold_rules {
    threshold_percent = 0.5
  }
  threshold_rules {
    threshold_percent = 0.9
  }
  threshold_rules {
    threshold_percent = 1.0
  }

  all_updates_rule {
    monitoring_notification_channels = [google_monitoring_notification_channel.on_call.id]
  }
}
