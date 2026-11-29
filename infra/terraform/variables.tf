variable "region" {
  type    = string
  default = "ap-southeast-2"
}

variable "availability_zone" {
  description = "AWS availability zone for the subnet"
  type        = string
  default     = "ap-southeast-2a"
}

variable "operator_cidr" {
  description = "Your public IPv4 in /32 notation for SSH access"
  type        = string
  default     = "203.0.113.10/32"
  validation {
    condition     = can(cidrnetmask(var.operator_cidr)) && endswith(var.operator_cidr, "/32")
    error_message = "Supply a single operator IPv4 address with /32."
  }
}

variable "web_cidrs" {
  description = "CIDR blocks allowed to access HTTPS port 443"
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "ssh_public_key_path" {
  description = "Path to the SSH public key for EC2 key pair"
  type        = string
  default     = "/Users/lekym/Downloads/Project.pub"
}

variable "ssh_private_key_path" {
  description = "Local private key path used in generated SSH helper commands"
  type        = string
  default     = "/Users/lekym/Downloads/Project.pem"
}

variable "vpc_cidr" {
  description = "CIDR block for the VPC"
  type        = string
  default     = "10.20.0.0/16"
}

variable "instance_type" {
  description = "EC2 instance type for the Main Server"
  type        = string
  default     = "m7i-flex.large"
}

variable "app_name" {
  description = "Application name used for resource naming"
  type        = string
  default     = "cscapp"
}

variable "k3s_version" {
  description = "K3s server version to install on the Main Server"
  type        = string
  default     = "v1.28.4+k3s1"
}

variable "confirm_free_tier" {
  description = "Confirm the AWS account currently has Free Tier coverage for the 8 GiB node."
  type        = bool
  default     = true
}

variable "enable_metrics_server" {
  description = "Keep the packaged K3s Metrics Server enabled"
  type        = bool
  default     = true
}

variable "ecr_image_tag_mutability" {
  description = "ECR image tag mutability: MUTABLE or IMMUTABLE"
  type        = string
  default     = "MUTABLE"
}

variable "ecr_scan_on_push" {
  description = "Whether to scan ECR images on push"
  type        = bool
  default     = true
}

variable "ecr_force_delete" {
  description = "Whether Terraform can delete ECR repositories even if they contain images"
  type        = bool
  default     = true
}

variable "environment" {
  description = "Deployment environment used for resource naming"
  type        = string
  default     = "production"
}

variable "eks_enabled" {
  description = "Whether to create the EKS cluster and managed worker nodes"
  type        = bool
  default     = true
}

variable "eks_version" {
  description = "EKS Kubernetes version"
  type        = string
  default     = "1.36"
}

variable "eks_public_access_cidr_blocks" {
  description = "CIDR blocks allowed to reach the public EKS API endpoint"
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "eks_node_instance_types" {
  description = "Instance types for EKS managed worker nodes"
  type        = list(string)
  default     = ["m7i-flex.large"]
}

variable "eks_node_capacity_type" {
  description = "Capacity type for EKS managed worker nodes"
  type        = string
  default     = "ON_DEMAND"
}

variable "eks_node_disk_size" {
  description = "Disk size in GB for EKS worker nodes"
  type        = number
  default     = 20
}

variable "eks_node_min_size" {
  description = "Minimum number of EKS worker nodes"
  type        = number
  default     = 1
}

variable "eks_node_desired_size" {
  description = "Desired number of EKS worker nodes"
  type        = number
  default     = 1
}

variable "eks_node_max_size" {
  description = "Maximum number of EKS worker nodes"
  type        = number
  default     = 3
}

variable "eks_admin_role_arn" {
  description = "IAM principal ARN to grant admin access to the EKS cluster"
  type        = string
  default     = ""
}

variable "public_subnet_cidrs" {
  description = "Public subnet CIDRs"
  type        = list(string)
  default     = ["10.20.1.0/24", "10.20.2.0/24"]
}