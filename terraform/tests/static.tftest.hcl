mock_provider "aws" {
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::example-game" }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:distribution/EXAMPLE" }
  }
}

variables {
  aws_account_id = "123456789012"
}

run "private_origin" {
  command = plan

  assert {
    condition = (
      aws_s3_bucket_public_access_block.site.block_public_acls &&
      aws_s3_bucket_public_access_block.site.block_public_policy &&
      aws_s3_bucket_public_access_block.site.ignore_public_acls &&
      aws_s3_bucket_public_access_block.site.restrict_public_buckets &&
      one(aws_s3_bucket_ownership_controls.site.rule).object_ownership == "BucketOwnerEnforced"
    )
    error_message = "S3 must block public access and disable object ACLs."
  }
  assert {
    condition = (
      aws_cloudfront_distribution.site.default_root_object == "index.html" &&
      aws_cloudfront_distribution.site.default_cache_behavior[0].viewer_protocol_policy == "redirect-to-https" &&
      aws_cloudfront_origin_access_control.site.signing_behavior == "always" &&
      aws_cloudfront_origin_access_control.site.signing_protocol == "sigv4"
    )
    error_message = "Serve the game over HTTPS and sign every origin request."
  }
}

# Use the mocked apply so computed IDs and the encoded policy can be compared.
run "read_scope" {
  command = apply

  assert {
    condition = (
      one(aws_cloudfront_distribution.site.origin).origin_access_control_id == aws_cloudfront_origin_access_control.site.id &&
      aws_cloudfront_distribution.site.default_cache_behavior[0].response_headers_policy_id == aws_cloudfront_response_headers_policy.site.id &&
      aws_cloudfront_response_headers_policy.site.security_headers_config[0].strict_transport_security[0].access_control_max_age_sec == 31536000 &&
      strcontains(local.site_content_security_policy, "frame-ancestors 'none'")
    )
    error_message = "Attach the access control and the browser security policy to this distribution."
  }

  assert {
    condition = jsondecode(aws_s3_bucket_policy.site.policy).Statement == [{
      Sid       = "AllowCloudFrontRead"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = [for path in ["health.json", "index.html", "assets/*"] : "${aws_s3_bucket.site.arn}/${path}"]
      Condition = {
        StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.site.arn }
      }
    }]
    error_message = "Only this distribution may read the three public paths under this policy."
  }
}
