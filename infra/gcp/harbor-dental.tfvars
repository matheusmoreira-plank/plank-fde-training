# Harbor Dental's own stack (Day 36): the same root as the shared
# deployment, in a project of its own, with its own network, database,
# key and host. Its conversations carry patient data, so nothing is shared
# with another customer. Its state goes under its own prefix:
#
#   terraform init -backend-config=bucket=<state bucket> -backend-config=prefix=harbor-dental/production
#   terraform plan -var-file=harbor-dental.tfvars
#
# Its images are built with CUSTOMER=harbor-dental, as a tenant is a build.
project     = "harbor-dental-workbot"
environment = "production"
tenant      = "harbor-dental"
domain      = "workbot.harbordental.example"
