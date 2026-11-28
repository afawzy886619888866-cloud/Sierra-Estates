#!/usr/bin/env bash
# Validate the repository, then deploy the unified Cloudflare Worker.
# Cloudflare credentials and runtime secrets must already be configured by the operator.
set -euo pipefail

cd "$(dirname "$0")/.."
pnpm check:backend
pnpm check:public-env
pnpm deploy:check
pnpm deploy:prod
