terraform {
  required_version = ">= 1.7.0"

  required_providers {
    alicloud = {
      source  = "aliyun/alicloud"
      version = "~> 1.291.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9.0"
    }
  }
}

provider "alicloud" {
  region = var.region

  sign_version {
    oss = "v4"
    sls = "v4"
  }
}
