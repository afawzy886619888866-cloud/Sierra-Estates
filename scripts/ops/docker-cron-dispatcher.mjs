#!/usr/bin/env node
/**
 * docker-cron-dispatcher.mjs — Standalone Docker & Host Cron Dispatcher for Sierra Estates
 * 
 * Provides an autonomous fallback for when GitHub Actions has zero minutes
 * or is disabled. Calls the authoritative Cloudflare Worker cron dispatcher
 * `/api/cron/dispatch/[target]` using `CRON_SECRET`.
 * 
 * Usage:
 *   node scripts/ops/docker-cron-dispatcher.mjs [target] [--force]
 *   node scripts/ops/docker-cron-dispatcher.mjs night
 *   node scripts/ops/docker-cron-dispatcher.mjs morning
 *   node scripts/ops/docker-cron-dispatcher.mjs lead-timers
 *   node scripts/ops/docker-cron-dispatcher.mjs whatsapp-dispatch
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

// Attempt loading env files in order of precedence
function loadEnv() {
  const envPaths = [
    path.join(ROOT_DIR, 'infra', '.env'),
    path.join(ROOT_DIR, '.env.local'),
    path.join(ROOT_DIR, '.env'),
  ];
  for (const envPath of envPaths) {
    if (fs.existsSync(envPath)) {
      try {
        const content = fs.readFileSync(envPath, 'utf8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const idx = trimmed.indexOf('=');
          if (idx === -1) continue;
          const key = trimmed.slice(0, idx).trim();
          const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      } catch (_) {}
    }
  }
}

loadEnv();

const target = process.argv[2] || process.env.TARGET || 'night';
const force = process.argv.includes('--force') || process.env.FORCE === '1' ? '1' : '0';
const siteUrl = (process.env.SITE_URL || process.env.SIERRA_API_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
const cronSecret = process.env.CRON_SECRET;

if (!cronSecret) {
  console.error('[docker-cron-dispatcher] ERROR: CRON_SECRET is not configured in environment or infra/.env');
  process.exit(1);
}

const dispatchUrl = `${siteUrl}/api/cron/dispatch/${encodeURIComponent(target)}?source=docker-cron-dispatcher&force=${force}`;
console.log(`[docker-cron-dispatcher] Dispatching target '${target}' to ${siteUrl} (force=${force})...`);

try {
  const res = await fetch(dispatchUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      'User-Agent': 'Sierra-Docker-Cron-Dispatcher/1.0',
    },
    signal: AbortSignal.timeout(120000),
  });

  const bodyText = await res.text();
  let jsonResult = null;
  try {
    jsonResult = JSON.parse(bodyText);
  } catch (_) {}

  if (res.ok) {
    console.log(`[docker-cron-dispatcher] SUCCESS (${res.status}):`);
    console.log(jsonResult ? JSON.stringify(jsonResult, null, 2) : bodyText);
    process.exit(0);
  } else {
    console.error(`[docker-cron-dispatcher] FAILED (${res.status}):`, bodyText);
    process.exit(1);
  }
} catch (err) {
  console.error('[docker-cron-dispatcher] EXCEPTION:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
