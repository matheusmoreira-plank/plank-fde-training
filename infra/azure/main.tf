# WorkBot on an Azure VM (Day 35), for a customer whose policy allows only
# virtual machines it hardens itself: a network with no SSH rule, a
# Standard load balancer probing /api/health, an outbound rule for the
# model's API, and an Ubuntu 24.04 VM with its own identity. cloud-init
# (cloud-init.yaml) installs Docker and a systemd unit that runs the web
# image read-only, as user 1000, with every capability dropped; a script
# reads the keys from Key Vault into memory. No key passes through
# Terraform: the vault is made empty, and the account owner sets each
# secret in it. Container Apps is the managed alternative.

terraform {
  required_version = ">= 1.11"
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "~> 5.16" }
  }
  backend "azurerm" {}
}

provider "azurerm" {
  features {}
  subscription_id = var.subscription_id
}

variable "subscription_id" { type = string }

variable "location" {
  type    = string
  default = "westeurope"
}

variable "environment" {
  type    = string
  default = "production"
}

variable "image" {
  type        = string
  description = "The web image, by its commit's tag, such as workbot.azurecr.io/web:0ac0987"
}

variable "admin_ssh_public_key" {
  type        = string
  description = "Required by the VM resource; no rule lets SSH in"
}

locals {
  name   = "workbot-${var.environment}"
  labels = { app = "workbot", env = var.environment }
  port   = 3000
}

data "azurerm_client_config" "current" {}

resource "azurerm_resource_group" "this" {
  name     = local.name
  location = var.location
  tags     = local.labels
}

resource "azurerm_virtual_network" "this" {
  name                = local.name
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  address_space       = ["10.30.0.0/16"]
  tags                = local.labels
}

resource "azurerm_subnet" "app" {
  name                 = "app"
  resource_group_name  = azurerm_resource_group.this.name
  virtual_network_name = azurerm_virtual_network.this.name
  address_prefixes     = ["10.30.1.0/24"]
}

# The app's port, and nothing else: no SSH rule, so the default deny
# keeps every other inbound port shut.
resource "azurerm_network_security_group" "app" {
  name                = local.name
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  tags                = local.labels

  security_rule {
    name                       = "app"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = tostring(local.port)
    source_address_prefix      = "Internet"
    destination_address_prefix = "*"
  }
}

resource "azurerm_subnet_network_security_group_association" "app" {
  subnet_id                 = azurerm_subnet.app.id
  network_security_group_id = azurerm_network_security_group.app.id
}

resource "azurerm_public_ip" "lb" {
  name                = "${local.name}-lb"
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  allocation_method   = "Static"
  sku                 = "Standard"
  tags                = local.labels
}

resource "azurerm_lb" "this" {
  name                = local.name
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  sku                 = "Standard"
  tags                = local.labels

  frontend_ip_configuration {
    name                 = "public"
    public_ip_address_id = azurerm_public_ip.lb.id
  }
}

resource "azurerm_lb_backend_address_pool" "app" {
  name            = "app"
  loadbalancer_id = azurerm_lb.this.id
}

resource "azurerm_lb_probe" "health" {
  name            = "health"
  loadbalancer_id = azurerm_lb.this.id
  protocol        = "Http"
  port            = local.port
  request_path    = "/api/health"
}

resource "azurerm_lb_rule" "http" {
  name                           = "http"
  loadbalancer_id                = azurerm_lb.this.id
  protocol                       = "Tcp"
  frontend_port                  = 80
  backend_port                   = local.port
  frontend_ip_configuration_name = "public"
  backend_address_pool_ids       = [azurerm_lb_backend_address_pool.app.id]
  probe_id                       = azurerm_lb_probe.health.id
  disable_outbound_snat          = true
}

# The VM reaches the model's API and Key Vault through the outbound rule,
# as it has no public address of its own.
resource "azurerm_lb_outbound_rule" "egress" {
  name                    = "egress"
  loadbalancer_id         = azurerm_lb.this.id
  protocol                = "All"
  backend_address_pool_id = azurerm_lb_backend_address_pool.app.id

  frontend_ip_configuration {
    name = "public"
  }
}

resource "azurerm_network_interface" "app" {
  name                = local.name
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  tags                = local.labels

  ip_configuration {
    name                          = "app"
    subnet_id                     = azurerm_subnet.app.id
    private_ip_address_allocation = "Dynamic"
  }
}

resource "azurerm_network_interface_backend_address_pool_association" "app" {
  network_interface_id    = azurerm_network_interface.app.id
  ip_configuration_name   = "app"
  backend_address_pool_id = azurerm_lb_backend_address_pool.app.id
}

# The keys, in a vault Terraform makes empty; the VM's own identity reads
# them, and nothing else does.
resource "azurerm_key_vault" "this" {
  name                       = replace("${local.name}-keys", "-", "")
  location                   = azurerm_resource_group.this.location
  resource_group_name        = azurerm_resource_group.this.name
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = true
  tags                       = local.labels
}

resource "azurerm_linux_virtual_machine" "app" {
  name                            = local.name
  location                        = azurerm_resource_group.this.location
  resource_group_name             = azurerm_resource_group.this.name
  size                            = "Standard_B2s"
  admin_username                  = "workbot"
  disable_password_authentication = true
  network_interface_ids           = [azurerm_network_interface.app.id]
  tags                            = local.labels
  custom_data = base64encode(templatefile("${path.module}/cloud-init.yaml", {
    image = var.image
    vault = azurerm_key_vault.this.name
    port  = local.port
  }))

  admin_ssh_key {
    username   = "workbot"
    public_key = var.admin_ssh_public_key
  }

  identity {
    type = "SystemAssigned"
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Premium_LRS"
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }
}

resource "azurerm_role_assignment" "keys" {
  scope                = azurerm_key_vault.this.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_linux_virtual_machine.app.identity[0].principal_id
}

output "address" {
  value = azurerm_public_ip.lb.ip_address
}
