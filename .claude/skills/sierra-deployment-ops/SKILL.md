---
name: sierra-deployment-ops
description: Deployment and infrastructure management for Cloudflare Workers, Supabase, and worker services.
---

# Sierra Deployment Ops Skill

## Overview

Automates and validates deployments for the Sierra Estates platform across Cloudflare,
Supabase, and worker infrastructure. Firebase and Vercel deployments are retired.

## Deployment Workflows

### 1. Cloudflare Production

- Production deployment: `.github/workflows/deploy-cloudflare.yml`
- Worker configuration: `apps/sierra-estates-realty/wrangler.jsonc`
- Build and preview: `pnpm --filter sierra-estates-client-page build:cf`

### 2. Supabase Schema and Data

- Validate backend policy: `pnpm check:backend`
- Validate deployment readiness: `pnpm deploy:check`
- Apply the canonical schema: `pnpm deploy:supabase`
- Migrate data into Supabase: `pnpm migrate:supabase`

### 3. Pre-Deploy Validation Checklist

1. `pnpm type-check`
2. `pnpm lint`
3. `pnpm test:ci`
4. `pnpm check:backend`
5. `pnpm deploy:check`
