#!/usr/bin/env node
/**
 * Unified root environment loader for Sierra Estates (`lib/env/load-sierra-env.mjs`).
 *
 * Reads `config/sierra-system-manifest.json` as the single source of truth, loads
 * local env files without overwriting existing process variables (unless override
 * is requested), and enforces a fail-fast kill-switch + Telegram alert whenever
 * a banned legacy Supabase project ref, retired Sheet GID/workbook, or retired
 * platform credential (Firebase/Firestore/Vercel) appears in the environment.
 *
 * CLI:
 *   node lib/env/load-sierra-env.mjs --check
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const MANIFEST_PATH = path.join(REPO_ROOT, 'config', 'sierra-system-manifest.json');

export class SierraEnvKillSwitchError extends Error {
  constructor(message, violations = []) {
    super(message);
    this.name = 'SierraEnvKillSwitchError';
    this.violations = violations;
  }
}

export function loadSystemManifest(manifestPath = MANIFEST_PATH) {
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value ?? '')).digest('hex');
}

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      out[key] = val;
    }
  }
  return out;
}

const BANNED_ENV_KEY_PATTERNS = [
  /^(?:NEXT_PUBLIC_|VITE_)?FIREBASE_/i,
  /^(?:NEXT_PUBLIC_|VITE_)?FIRESTORE_/i,
  /^VERCEL_(?:TOKEN|ORG_ID|PROJECT_ID|OIDC_TOKEN)$/i,
];

/**
 * Validate an env dictionary against `sierra-system-manifest.json`.
 * Returns `{ ok: boolean, violations: Array<{ key: string, reason: string }> }`.
 */
export function inspectSierraEnv(envObj = process.env, manifest = loadSystemManifest()) {
  const violations = [];
  const allowedRefs = new Set(manifest.security?.allowedSupabaseRefs || [manifest.supabase.activeRef]);
  const bannedHashes = new Set(Object.values(manifest.security?.bannedLegacyRefSha256 || {}));
  const allowExample = envObj.CI === 'true' || envObj.NODE_ENV === 'test';

  for (const [key, rawVal] of Object.entries(envObj)) {
    const value = String(rawVal ?? '').trim();
    if (!value) continue;

    // 1. Retired platform credentials (Firebase / Firestore / Vercel)
    if (BANNED_ENV_KEY_PATTERNS.some((re) => re.test(key))) {
      violations.push({ key, reason: `banned_legacy_platform_env:${key}` });
    }

    // 2. Direct SHA-256 match against banned legacy IDs/GIDs/refs
    if (bannedHashes.has(sha256(value))) {
      violations.push({ key, reason: 'banned_legacy_ref_sha256_match' });
    }

    // 3. Scan embedded Supabase URLs/refs
    const urlMatches = value.matchAll(/https?:\/\/([a-z0-9-]+)\.supabase\.co/gi);
    for (const m of urlMatches) {
      const ref = m[1].toLowerCase();
      if (allowedRefs.has(ref)) continue;
      if (allowExample && (ref === 'example' || ref === 'placeholder' || ref === 'test')) continue;
      if (bannedHashes.has(sha256(ref))) {
        violations.push({ key, reason: `banned_closed_supabase_ref_in_${key}` });
      } else {
        violations.push({ key, reason: `non_canonical_supabase_ref:${ref}` });
      }
    }

    // 4. Explicit project ref / GID keys
    if (/(?:SUPABASE_PROJECT_REF|MASTER_SHEET_GID|UNITS_SHEET_GID|OWNERS_SHEET_GID|INVENTORY_SHEET_GID|GOOGLE_SHEET_GID)/i.test(key)) {
      if (bannedHashes.has(sha256(value))) {
        violations.push({ key, reason: `banned_legacy_id_in_${key}` });
      }
      if (/SUPABASE_PROJECT_REF/i.test(key) && !allowedRefs.has(value) && !(allowExample && value === 'example')) {
        violations.push({ key, reason: `non_canonical_supabase_project_ref:${value}` });
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

async function sendKillSwitchTelegramAlert(violations, envObj = process.env, fetchImpl = globalThis.fetch) {
  const token = String(envObj.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(envObj.TELEGRAM_ADMIN_CHAT_ID || envObj.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId || typeof fetchImpl !== 'function') {
    return { sent: false, reason: 'telegram_unconfigured' };
  }
  const summary = violations.map((v) => `${v.key}: ${v.reason}`).join('\n');
  const text = [
    '🚨 <b>SIERRA ENV KILL-SWITCH TRIGGERED</b>',
    'Banned legacy ref/platform detected during startup env validation:',
    `<code>${summary.slice(0, 800).replace(/[<>&]/g, '')}</code>`,
  ].join('\n');
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
    });
    return { sent: res.ok, status: res.status };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Validate env and trip the fail-fast kill-switch (+ Telegram alert) on violations.
 */
export async function validateSierraEnv(
  envObj = process.env,
  { manifest = loadSystemManifest(), dryRun = false, fetchImpl = globalThis.fetch } = {},
) {
  const result = inspectSierraEnv(envObj, manifest);
  if (!result.ok) {
    let alert = { sent: false, reason: 'dry_run' };
    if (!dryRun) {
      alert = await sendKillSwitchTelegramAlert(result.violations, envObj, fetchImpl);
    }
    const err = new SierraEnvKillSwitchError(
      `Sierra env kill-switch tripped (${result.violations.length} violation(s)): ${result.violations
        .map((v) => `${v.key}=${v.reason}`)
        .join(', ')}`,
      result.violations,
    );
    err.telegramAlert = alert;
    throw err;
  }
  return {
    ok: true,
    activeSupabaseRef: manifest.supabase.activeRef,
    masterSheetId: manifest.sheet.workbookId,
    masterSheetGid: manifest.sheet.tabGid,
    masterSheetRange: manifest.sheet.columnRange,
    brandSlogan: manifest.brand.slogan,
  };
}

/**
 * Load `.env.local`, `.env`, and optional `infra/.secrets.env` into `process.env`,
 * then validate via the kill-switch.
 */
export async function loadSierraEnv({
  rootDir = REPO_ROOT,
  files = ['.env.local', '.env', path.join('infra', '.secrets.env')],
  override = false,
  targetEnv = process.env,
  dryRun = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const manifest = loadSystemManifest(path.join(rootDir, 'config', 'sierra-system-manifest.json'));
  const loadedFiles = [];
  for (const rel of files) {
    const abs = path.isAbsolute(rel) ? rel : path.join(rootDir, rel);
    if (!fs.existsSync(abs)) continue;
    const parsed = parseEnvFile(abs);
    for (const [k, v] of Object.entries(parsed)) {
      if (override || !(k in targetEnv) || targetEnv[k] === undefined) {
        targetEnv[k] = v;
      }
    }
    loadedFiles.push(abs);
  }
  const validation = await validateSierraEnv(targetEnv, { manifest, dryRun, fetchImpl });
  return { ...validation, loadedFiles, manifest };
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const dryRun = process.argv.includes('--dry-run');
  if (checkOnly) {
    const res = await validateSierraEnv(process.env, { dryRun });
    console.log(
      `PASS sierra-env — ref=${res.activeSupabaseRef} sheet=${res.masterSheetId}:${res.masterSheetGid} (${res.masterSheetRange}) slogan="${res.brandSlogan}"`,
    );
    return;
  }
  const res = await loadSierraEnv({ dryRun });
  console.log(
    `Loaded ${res.loadedFiles.length} env file(s) — ref=${res.activeSupabaseRef} sheet=${res.masterSheetId}:${res.masterSheetGid} (${res.masterSheetRange})`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(`FAIL sierra-env — ${err.message}`);
    process.exit(1);
  });
}
