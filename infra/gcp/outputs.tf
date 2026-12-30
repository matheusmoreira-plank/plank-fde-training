output "load_balancer_ip" {
  value       = google_compute_global_address.lb.address
  description = "Point the domain's A record here"
}

output "registry" {
  value = "${var.region}-docker.pkg.dev/${var.project}/${google_artifact_registry_repository.images.repository_id}"
}

output "services" {
  value = { web = module.web.name, realtime = module.realtime.name }
}

output "service_account" {
  value = google_service_account.run.email
}
