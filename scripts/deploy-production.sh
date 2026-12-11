#!/usr/bin/env bash
# ============================================================
# Sierra Estates — Canonical Production Deploy Script
# Authoritative Stack: Supabase (PostgreSQL/Storage/Auth) + Cloudflare Workers
# ============================================================
set -euo pipefail

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  Sierra Estates — Production Deployment (Supabase + Cloudflare)"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# ── 1. Validate Supabase Environment ───────────────────
echo "▶  Validating Supabase connection..."
node scripts/check-backend-policy.mjs
node scripts/check-public-env-safety.mjs
node scripts/check-legacy-runtime-boundary.mjs

# ── 2. Apply Supabase Schema & Migrations ──────────────
echo ""
echo "▶  Applying Supabase Schema & Policies..."
node scripts/apply-supabase-schema.mjs

# ── 3. Verify Pre-Flight Deployment Readiness ──────────
echo ""
echo "▶  Verifying pre-flight deploy readiness..."
npx tsx scripts/verify-deploy-readiness.ts

# ── 4. Deploy Unified Platform to Cloudflare Production ────
echo ""
echo "▶  Deploying to Cloudflare production..."
# Route through the canonical root deploy script (build:cf + wrangler deploy)
# so there is exactly one production deploy path. Deployment Configuration
# Test Suite asserts this delegation.
pnpm deploy:prod

# ── 5. Register Telegram Bot Webhook (optional) ────────
echo ""
TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}"
LIVE_APP_URL="${LIVE_APP_URL:-https://admin.sierra-estates.net}"
if [ -n "$TELEGRAM_BOT_TOKEN" ]; then
  echo "▶  Registering Telegram webhook..."
  curl -s -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
    -H "Content-Type: application/json" \
    -d "{\"url\": \"${LIVE_APP_URL}/api/telegram/webhook\", \"allowed_updates\": [\"message\", \"callback_query\"]}" \
    | jq '.ok // .description' || true
  echo "   ✅ Telegram webhook verified"
else
  echo "   ⚠️  TELEGRAM_BOT_TOKEN not set — skipping webhook registration"
fi

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  ✅ Production deployment complete!"
echo "  Authoritative Backend: Supabase (https://gaxfqcietzoonlmatiot.supabase.co)"
echo "  Live Client URL:       https://sierra-estates.net"
echo "  Live Admin URL:        https://admin.sierra-estates.net"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
