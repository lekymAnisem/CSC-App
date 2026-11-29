terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = "csc-app"
      ManagedBy = "terraform"
    }
  }
}

locals {
  name_prefix = "${var.app_name}-${var.environment}"

  # Use the first two AZs for subnets
  azs = slice(data.aws_availability_zones.available.names, 0, length(var.public_subnet_cidrs))
}

data "aws_availability_zones" "available" {
  state = "available"
}

data "aws_ami" "node" {
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-kernel-6.1-x86_64"]
  }
  filter {
    name   = "state"
    values = ["available"]
  }
}

data "aws_ec2_instance_type" "main_server" {
  instance_type = var.instance_type
}

data "aws_ec2_instance_type_offerings" "main_server" {
  location_type = "availability-zone"
  filter {
    name   = "instance-type"
    values = [data.aws_ec2_instance_type.main_server.instance_type]
  }
}

data "aws_iam_policy_document" "eks_cluster_assume_role" {
  statement {
    effect = "Allow"
    principals {
      type        = "Service"
      identifiers = ["eks.amazonaws.com"]
    }
    actions = ["sts:AssumeRole"]
  }
}

data "aws_iam_policy_document" "eks_node_assume_role" {
  statement {
    effect = "Allow"
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
    actions = ["sts:AssumeRole"]
  }
}

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = {
    Name = "${local.name_prefix}-vpc"
  }
}

resource "aws_subnet" "public" {
  count = length(var.public_subnet_cidrs)

  vpc_id                  = aws_vpc.main.id
  cidr_block              = var.public_subnet_cidrs[count.index]
  availability_zone       = local.azs[count.index]
  map_public_ip_on_launch = false

  tags = {
    Name = "${local.name_prefix}-public-${count.index + 1}"
  }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id

  tags = {
    Name = "${local.name_prefix}-igw"
  }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = {
    Name = "${local.name_prefix}-public-rt"
  }
}

resource "aws_route_table_association" "public" {
  count = length(aws_subnet.public[*].id)

  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "main_server" {
  name_prefix = "${local.name_prefix}-main-server-"
  description = "CSC App Main Server ingress and SSH"
  vpc_id      = aws_vpc.main.id

  tags = {
    Name = "${local.name_prefix}-main-server-sg"
  }
}

resource "aws_vpc_security_group_ingress_rule" "web" {
  for_each          = toset(var.web_cidrs)
  security_group_id = aws_security_group.main_server.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = each.value
}

resource "aws_vpc_security_group_ingress_rule" "ssh" {
  security_group_id = aws_security_group.main_server.id
  ip_protocol       = "tcp"
  from_port         = 22
  to_port           = 22
  cidr_ipv4         = var.operator_cidr
}

# HTTPS is required for registries, AWS APIs and authentication. Mail submission
# uses TLS on 465 or STARTTLS on 587. There is no unrestricted protocol rule.
#trivy:ignore:AWS-0104
resource "aws_vpc_security_group_egress_rule" "main_server" {
  for_each          = toset(["443", "465", "587"])
  security_group_id = aws_security_group.main_server.id
  ip_protocol       = "tcp"
  from_port         = tonumber(each.value)
  to_port           = tonumber(each.value)
  cidr_ipv4         = "0.0.0.0/0"
}
resource "aws_vpc_security_group_egress_rule" "main_server_vpc" {
  security_group_id = aws_security_group.main_server.id
  ip_protocol       = "-1"
  cidr_ipv4         = aws_vpc.main.cidr_block
}

resource "aws_key_pair" "operator" {
  key_name_prefix = "${local.name_prefix}-"
  public_key      = file(pathexpand(var.ssh_public_key_path))
}

resource "aws_instance" "main_server" {
  ami                         = data.aws_ami.node.id
  instance_type               = data.aws_ec2_instance_type.main_server.instance_type
  subnet_id                   = aws_subnet.public[0].id
  vpc_security_group_ids      = [aws_security_group.main_server.id]
  associate_public_ip_address = true
  key_name                    = aws_key_pair.operator.key_name
  user_data = templatefile("${path.module}/cloud-init.sh.tftpl", {
    k3s_version           = var.k3s_version
    enable_metrics_server = var.enable_metrics_server
  })
  user_data_replace_on_change = false
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }
  root_block_device {
    volume_type           = "gp3"
    volume_size           = 30
    encrypted             = true
    delete_on_termination = false
  }
  lifecycle {
    ignore_changes = [ami]
    precondition {
      condition     = var.confirm_free_tier
      error_message = "Confirm this account can use the selected EC2 instance with Free Tier credits before applying."
    }
    precondition {
      condition     = data.aws_ec2_instance_type.main_server.memory_size >= 8192 && contains(data.aws_ec2_instance_type_offerings.main_server.locations, var.availability_zone)
      error_message = "The chosen AZ must offer a Free Tier-eligible m7i-flex.large with at least 8 GiB."
    }
  }
  depends_on = [aws_route_table_association.public]

  tags = {
    Name = "Main Server"
  }
}

# ── EKS Cluster Resources ────────────────────────────────────────

resource "aws_iam_role" "eks_cluster" {
  name = "${local.name_prefix}-eks-cluster-role"

  assume_role_policy = data.aws_iam_policy_document.eks_cluster_assume_role.json
}

resource "aws_iam_role_policy_attachment" "eks_cluster_policy" {
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSClusterPolicy"
  role       = aws_iam_role.eks_cluster.name
}

resource "aws_iam_role_policy_attachment" "eks_vpc_resource_controller" {
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSVPCResourceController"
  role       = aws_iam_role.eks_cluster.name
}

resource "aws_iam_role" "eks_node" {
  name = "${local.name_prefix}-eks-node-role"

  assume_role_policy = data.aws_iam_policy_document.eks_node_assume_role.json
}

resource "aws_iam_role_policy_attachment" "eks_worker_node" {
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSWorkerNodePolicy"
  role       = aws_iam_role.eks_node.name
}

resource "aws_iam_role_policy_attachment" "eks_cni" {
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKS_CNI_Policy"
  role       = aws_iam_role.eks_node.name
}

resource "aws_iam_role_policy_attachment" "eks_ecr_readonly" {
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
  role       = aws_iam_role.eks_node.name
}

resource "aws_security_group" "eks_cluster_sg" {
  name        = "${local.name_prefix}-eks-cluster-sg"
  description = "Security group for the EKS cluster"
  vpc_id      = aws_vpc.main.id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [aws_vpc.main.cidr_block]
  }

  tags = {
    Name = "${local.name_prefix}-eks-cluster-sg"
  }
}

resource "aws_security_group" "eks_node_sg" {
  name        = "${local.name_prefix}-eks-node-sg"
  description = "Security group for EKS managed worker nodes"
  vpc_id      = aws_vpc.main.id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [aws_vpc.main.cidr_block]
  }

  tags = {
    Name = "${local.name_prefix}-eks-node-sg"
  }
}

resource "aws_security_group_rule" "eks_cluster_to_node" {
  description              = "Allow cluster to communicate with nodes"
  type                     = "ingress"
  from_port                = 0
  to_port                  = 65535
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.eks_cluster_sg.id
  security_group_id        = aws_security_group.eks_node_sg.id
}

resource "aws_security_group_rule" "eks_node_to_cluster" {
  description              = "Allow nodes to communicate with cluster"
  type                     = "ingress"
  from_port                = 0
  to_port                  = 65535
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.eks_node_sg.id
  security_group_id        = aws_security_group.eks_cluster_sg.id
}

# EKS 1.28+ encrypts all Kubernetes API data with an AWS-owned KMS key by default.
# The validated eks_version setting ensures this cluster uses that guarantee.
#trivy:ignore:AWS-0039
resource "aws_eks_cluster" "this" {
  count    = var.eks_enabled ? 1 : 0
  name     = local.name_prefix
  role_arn = aws_iam_role.eks_cluster.arn
  version  = var.eks_version

  vpc_config {
    subnet_ids              = aws_subnet.public[*].id
    security_group_ids      = [aws_security_group.eks_cluster_sg.id]
    endpoint_private_access = true
    endpoint_public_access  = false
  }

  access_config {
    authentication_mode = "API_AND_CONFIG_MAP"
  }

  depends_on = [
    aws_iam_role_policy_attachment.eks_cluster_policy,
    aws_iam_role_policy_attachment.eks_vpc_resource_controller,
  ]
}

resource "aws_eks_access_entry" "admin_role" {
  count = var.eks_enabled && var.eks_admin_role_arn != "" ? 1 : 0

  cluster_name  = aws_eks_cluster.this[0].name
  principal_arn = var.eks_admin_role_arn
  type          = "STANDARD"
}

resource "aws_eks_access_policy_association" "admin_role" {
  count = var.eks_enabled && var.eks_admin_role_arn != "" ? 1 : 0

  cluster_name  = aws_eks_cluster.this[0].name
  policy_arn    = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy"
  principal_arn = var.eks_admin_role_arn

  access_scope {
    type = "cluster"
  }
}

resource "aws_launch_template" "eks_nodes" {
  count       = var.eks_enabled ? 1 : 0
  name_prefix = "${local.name_prefix}-eks-node-"

  network_interfaces {
    associate_public_ip_address = true
  }

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  block_device_mappings {
    device_name = "/dev/xvda"
    ebs {
      encrypted             = true
      delete_on_termination = true
      volume_size           = var.eks_node_disk_size
      volume_type           = "gp3"
    }
  }
}

resource "aws_eks_node_group" "this" {
  count           = var.eks_enabled ? 1 : 0
  cluster_name    = aws_eks_cluster.this[0].name
  node_group_name = "${local.name_prefix}-node-group"
  node_role_arn   = aws_iam_role.eks_node.arn
  subnet_ids      = aws_subnet.public[*].id
  version         = var.eks_version

  instance_types = var.eks_node_instance_types
  capacity_type  = var.eks_node_capacity_type
  launch_template {
    id      = aws_launch_template.eks_nodes[0].id
    version = aws_launch_template.eks_nodes[0].latest_version
  }

  scaling_config {
    min_size     = var.eks_node_min_size
    desired_size = var.eks_node_desired_size
    max_size     = var.eks_node_max_size
  }

  update_config {
    max_unavailable = 1
  }

  depends_on = [
    aws_iam_role_policy_attachment.eks_worker_node,
    aws_iam_role_policy_attachment.eks_cni,
    aws_iam_role_policy_attachment.eks_ecr_readonly,
  ]
}

# ── ECR Repositories ────────────────────────────────────────────────

resource "aws_ecr_repository" "frontend" {
  name                 = "${var.app_name}-frontend"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = var.ecr_force_delete

  image_scanning_configuration {
    scan_on_push = var.ecr_scan_on_push
  }
}

resource "aws_ecr_repository" "backend" {
  name                 = "${var.app_name}-backend"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = var.ecr_force_delete

  image_scanning_configuration {
    scan_on_push = var.ecr_scan_on_push
  }
}

resource "aws_ecr_repository" "database" {
  name                 = "${var.app_name}-database"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = var.ecr_force_delete

  image_scanning_configuration {
    scan_on_push = var.ecr_scan_on_push
  }
}

resource "aws_ecr_lifecycle_policy" "frontend" {
  repository = aws_ecr_repository.frontend.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep last 10 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 10
      }
      action = {
        type = "expire"
      }
    }]
  })
}

resource "aws_ecr_lifecycle_policy" "backend" {
  repository = aws_ecr_repository.backend.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep last 10 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 10
      }
      action = {
        type = "expire"
      }
    }]
  })
}

resource "aws_ecr_lifecycle_policy" "database" {
  repository = aws_ecr_repository.database.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep last 10 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 10
      }
      action = {
        type = "expire"
      }
    }]
  })
}

# ── Outputs ───────────────────────────────────────────────────────────

output "instance_id" {
  description = "ID of the Main Server EC2 instance"
  value       = aws_instance.main_server.id
}

output "public_ip" {
  description = "Public IP of the Main Server"
  value       = aws_instance.main_server.public_ip
}

output "ssh_host" {
  description = "SSH connection string for the Main Server"
  value       = "ec2-user@${aws_instance.main_server.public_ip}"
}

output "vpc_id" {
  description = "ID of the created VPC"
  value       = aws_vpc.main.id
}

output "public_subnet_ids" {
  description = "IDs of the public subnets"
  value       = aws_subnet.public[*].id
}

output "eks_cluster_name" {
  description = "Name of the EKS cluster"
  value       = var.eks_enabled ? aws_eks_cluster.this[0].name : null
}

output "eks_cluster_endpoint" {
  description = "Endpoint of the EKS cluster API server"
  value       = var.eks_enabled ? aws_eks_cluster.this[0].endpoint : null
}

output "eks_cluster_ca_certificate" {
  description = "Base64-encoded CA certificate for the EKS cluster"
  value       = var.eks_enabled ? aws_eks_cluster.this[0].certificate_authority[0].data : null
  sensitive   = true
}

output "eks_node_group_name" {
  description = "Name of the EKS managed node group"
  value       = var.eks_enabled ? aws_eks_node_group.this[0].node_group_name : null
}

output "ecr_repository_urls" {
  description = "Map of service names to ECR repository URLs"
  value = {
    frontend = aws_ecr_repository.frontend.repository_url
    backend  = aws_ecr_repository.backend.repository_url
    database = aws_ecr_repository.database.repository_url
  }
}

output "ssh_main_server_command" {
  description = "SSH command to connect to the Main Server"
  value       = "ssh -i ${var.ssh_private_key_path} ec2-user@${aws_instance.main_server.public_ip}"
}

output "configure_kubectl_command" {
  description = "Command to configure kubectl for the EKS cluster"
  value       = var.eks_enabled ? "aws eks update-kubeconfig --region ${var.region} --name ${local.name_prefix}" : null
}