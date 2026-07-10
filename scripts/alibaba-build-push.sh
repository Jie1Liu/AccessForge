#!/usr/bin/env bash
set -euo pipefail

: "${ACR_REGISTRY:?Set ACR_REGISTRY, for example example.registry.cn-hangzhou.aliyuncs.com}"
: "${ACR_NAMESPACE:=accessforge}"
: "${IMAGE_TAG:?Set IMAGE_TAG to an immutable Git commit SHA}"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required" >&2
  exit 1
fi

if [[ "${IMAGE_TAG}" == "latest" ]]; then
  echo "Refusing mutable image tag 'latest'; use a Git SHA." >&2
  exit 1
fi

docker buildx inspect >/dev/null

docker buildx build \
  --platform linux/amd64 \
  --file infra/docker/api.Dockerfile \
  --tag "${ACR_REGISTRY}/${ACR_NAMESPACE}/api:${IMAGE_TAG}" \
  --provenance=true \
  --sbom=true \
  --push \
  .

echo "Pushed ${ACR_REGISTRY}/${ACR_NAMESPACE}/api:${IMAGE_TAG}"
