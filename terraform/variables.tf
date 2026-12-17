variable "aws_account_id" {
  description = "AWS account ID approved for the delivery resources."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be a 12-digit AWS account ID."
  }
}

variable "aws_region" {
  description = "AWS region for the S3 origin."
  type        = string
  default     = "ap-northeast-1"
  nullable    = false
}

variable "environment" {
  description = "Environment label used in resource names."
  type        = string
  default     = "preview"
  nullable    = false

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}$", var.environment))
    error_message = "environment must start with a lowercase letter and contain up to 15 lowercase letters, digits, or hyphens."
  }
}
