# The Google Cloud APIs the stack uses (Day 37): an empty project has none
# of them, and the platform engineer's delivery test found 5 that the
# runbook never enabled. Terraform enables them first, and each resource
# that needs one waits for it. Service Usage and Resource Manager must be
# on before Terraform can enable anything, so the ordered sequence in
# docs/infrastructure.md enables those 2 with gcloud. Destroying the stack
# leaves the APIs on, as another stack in the project may use them.

locals {
  apis = [
    "artifactregistry.googleapis.com",
    "billingbudgets.googleapis.com",
    "cloudkms.googleapis.com",
    "compute.googleapis.com",
    "iam.googleapis.com",
    "monitoring.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "servicenetworking.googleapis.com",
    "sqladmin.googleapis.com",
  ]
}

resource "google_project_service" "api" {
  for_each           = toset(local.apis)
  service            = each.value
  disable_on_destroy = false
}
