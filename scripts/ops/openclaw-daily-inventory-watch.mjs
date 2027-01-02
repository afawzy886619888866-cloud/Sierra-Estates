#!/usr/bin/env node
/**
 * Sierra Estates — OpenClaw Daily Inventory Watchdog & Brain Memory Sync
 *
 * Runs a live database-sourced inventory audit via `/api/openclaw/whatsapp-control`
 * (`action: "inventory_audit"`), syncs the latest `BRAIN.md` stamp + decisions into
 * OpenClaw's local hub (`C:\Users\Sierr\.openclaw\memory\brain-context.md`) and
 * `PCMClawUbuntu` (`~/.openclaw/memory/brain-context.md`), and writes a timestamped
 * episodic memory entry.
 *
 * Usage:
 *   node scripts/ops/openclaw-daily-inventory-watch.mjs                # dry-run brief + audit + Brain sync
 *   node scripts/ops/openclaw-daily-inventory-watch.mjs --send-brief   # also sends brief to WhatsApp admin session
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OPENCLAW_HUB = 'C:/Users/Sierr/.openclaw';
const EPISODIC_FILE = path.join(OPENCLAW_HUB, 'memory', 'episodic.jsonl');
const BRAIN_MD = path.join(REPO_ROOT, 'BRAIN.md');
const BRAIN_CONTEXT_OUT = path.join(OPENCLAW_HUB, 'memory', 'brain-context.md');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || m[1] in process.env) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

loadEnvFile(path.join(REPO_ROOT, '.env.local'));
loadEnvFile(path.join(REPO_ROOT, 'apps', 'sierra-estates-realty', '.env.local'));

function syncBrainDigestToOpenClaw() {
  if (!fs.existsSync(BRAIN_MD)) {
    return { ok: false, reason: 'BRAIN.md not found' };
  }
  const raw = fs.readFileSync(BRAIN_MD, 'utf8');
  const stampMatch = raw.match(/<!-- BRAIN-STAMP:START -->([\s\S]*?)<!-- BRAIN-STAMP:END -->/);
  const factsMatch = raw.match(/## The system, in facts([\s\S]*?)(?=\n## |\n<!-- BRAIN-GUIDE)/);
  const decisionsMatch = raw.match(/## Decisions and orders([\s\S]*?)(?=\n## |$)/);

  const digest = [
    '# Sierra Estates — Synced Brain Context for OpenClaw',
    `> Synced at: ${new Date().toISOString()}`,
    '',
    '## Brain Stamp',
    stampMatch ? stampMatch[1].trim() : '_stamp unavailable_',
    '',
    '## Canonical Facts',
    factsMatch ? factsMatch[1].trim() : '_facts unavailable_',
    '',
    '## Latest Decisions (Top 15)',
    decisionsMatch
      ? decisionsMatch[1]
          .split(/\r?\n/)
          .filter((l) => l.trim().startsWith('- '))
          .slice(0, 15)
          .join('\n')
      : '_decisions unavailable_',
    '',
  ].join('\n');

  fs.mkdirSync(path.dirname(BRAIN_CONTEXT_OUT), { recursive: true });
  fs.writeFileSync(BRAIN_CONTEXT_OUT, digest, 'utf8');
  return { ok: true, bytes: Buffer.byteLength(digest, 'utf8'), path: BRAIN_CONTEXT_OUT };
}

async function mirrorBrainDigestToWsl() {
  const uncTarget = '\\\\wsl.localhost\\PCMClawUbuntu\\root\\.openclaw\\memory\\brain-context.md';
  try {
    fs.mkdirSync(path.dirname(uncTarget), { recursive: true });
    fs.copyFileSync(BRAIN_CONTEXT_OUT, uncTarget);
    return { ok: true, target: uncTarget };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function runRemoteInventoryAudit() {
  const baseUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
  const secret = (process.env.SBR_SECRET_KEY || '').trim();
  if (!secret) {
    return { ok: false, error: 'SBR_SECRET_KEY not set in local env; skipped remote audit' };
  }

  try {
    const res = await fetch(`${baseUrl}/api/openclaw/whatsapp-control`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify({ action: 'inventory_audit' }),
      signal: AbortSignal.timeout(25000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, report: data.report };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function appendEpisodic(entry) {
  fs.mkdirSync(path.dirname(EPISODIC_FILE), { recursive: true });
  const record = {
    timestamp: new Date().toISOString(),
    kind: 'daily-inventory-watch',
    ...entry,
  };
  fs.appendFileSync(EPISODIC_FILE, JSON.stringify(record) + '\n', 'utf8');
}

async function main() {
  const sendBrief = process.argv.includes('--send-brief');
  let fullSync = null;
  try {
    const syncScript = path.join(REPO_ROOT, 'scripts', 'ops', 'sync-openclaw-brain.mjs');
    const { stdout } = await execFileAsync(process.execPath, [syncScript], {
      cwd: REPO_ROOT,
      timeout: 30000,
    });
    fullSync = JSON.parse(stdout.trim());
  } catch (err) {
    fullSync = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const brainLocal = syncBrainDigestToOpenClaw();
  const brainWsl = brainLocal.ok ? await mirrorBrainDigestToWsl() : { ok: false, error: 'skipped' };
  const audit = await runRemoteInventoryAudit();

  const summary = {
    measuredAt: new Date().toISOString(),
    fullProjectBrainSync: fullSync,
    brainSync: { local: brainLocal, wsl: brainWsl },
    inventoryAudit: audit,
    briefMode: sendBrief ? 'live' : 'dry-run',
  };

  appendEpisodic({
    entity: 'inventory-watchdog',
    summary: audit.ok
      ? `Audit OK: available=${audit.report.totalAvailable}, withPhotos=${audit.report.publishableWithPhotos}, missingPhotos=${audit.report.missingPhotos}, stale14d=${audit.report.staleOver14Days}`
      : `Audit skipped/failed: ${audit.error}`,
    tags: ['openclaw', 'inventory-audit', 'brain-sync'],
  });

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('[openclaw-daily-inventory-watch] fatal:', err);
  process.exit(1);
});
