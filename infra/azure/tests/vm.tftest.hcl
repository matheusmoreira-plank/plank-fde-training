# Plans the Azure VM against a mocked provider (Day 35), with no
# subscription: the network admits nothing but the app's port, the load
# balancer probes /api/health, and the VM has its own identity.

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id = "00000000-0000-0000-0000-000000000000"
    }
  }
}

variables {
  subscription_id      = "00000000-0000-0000-0000-000000000000"
  image                = "workbot.azurecr.io/web:0ac0987"
  admin_ssh_public_key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA test"
}

run "vm" {
  command = plan

  assert {
    condition     = length(azurerm_network_security_group.app.security_rule) == 1
    error_message = "The network has one inbound rule."
  }

  assert {
    condition     = alltrue([for rule in azurerm_network_security_group.app.security_rule : rule.destination_port_range == "3000" && rule.access == "Allow"])
    error_message = "The one rule admits the app's port, and no other, such as SSH."
  }

  assert {
    condition     = azurerm_lb_probe.health.request_path == "/api/health"
    error_message = "The load balancer probes the app's health."
  }

  assert {
    condition     = azurerm_linux_virtual_machine.app.identity[0].type == "SystemAssigned"
    error_message = "The VM reads the keys with its own identity."
  }

  assert {
    condition     = azurerm_key_vault.this.rbac_authorization_enabled
    error_message = "The vault's access is by role, which only the VM's identity holds."
  }
}
