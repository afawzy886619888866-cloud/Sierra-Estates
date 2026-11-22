#!/usr/bin/env node
'use strict';
/**
 * seed-layla-scripts.mjs — sync config/layla-scripts.seed.json → Supabase bot_scripts.
 * ────────────────────────────────────────────────────────────────────────────
 * Content re-sync: upserts the 13 official Layla scripts (key, category,
 * title_ar, trigger_hint, body_ar). NEVER touches is_active — admin
 * activate/deactivate toggles survive a re-seed.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *     node scripts/seed-layla-scripts.mjs [--check]
 *
 * --check: validate the seed file content rules only (13 keys, no emojis,
 *          no {placeholders} in opening_message, opt-out word إلغاء present)
 *          without touching Supabase — exits 1 on violation.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// scripts/ → sierra-estates-realty/ → apps/ → repo root (config/layla-scripts.seed.json)
const SEED_PATH = path.resolve(__dirname, '..', '..', '..', 'config', 'layla-scripts.seed.json');
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]/u;
const CATEGORIES = new Set(['outreach', 'intent_reply', 'followup', 'commission_and_terms']);

function validate(seed) {
  const errors = [];
  const scripts = Array.isArray(seed.scripts) ? seed.scripts : [];
  if (scripts.length !== 13) errors.push(`expected 13 scripts, found ${scripts.length}`);
  const keys = new Set();
  for (const s of scripts) {
    if (!s.key || keys.has(s.key)) errors.push(`duplicate/missing key: ${s.key}`);
    keys.add(s.key);
    if (!CATEGORIES.has(s.category)) errors.push(`${s.key}: invalid category ${s.category}`);
    if (EMOJI_RE.test(String(s.body_ar || '')) || EMOJI_RE.test(String(s.title_ar || ''))) errors.push(`${s.key}: emoji detected`);
    if (!String(s.body_ar || '').trim()) errors.push(`${s.key}: empty body`);
    if (s.key === 'opening_message') {
      if (/\{[^}]+\}/.test(String(s.body_ar))) errors.push('opening_message: dynamic placeholder detected');
      if (!String(s.body_ar).includes('إلغاء')) errors.push('opening_message: opt-out instruction (إلغاء) missing');
    }
  }
  return errors;
}

const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
const errors = validate(seed);

if (errors.length > 0) {
  console.error('SEED INVALID:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`Seed OK: ${seed.scripts.length} scripts, content rules satisfied.`);

if (process.argv.includes('--check')) {
  console.log('--check passed (no Supabase writes).');
  process.exit(0);
}

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!SUPABASE_URL || !KEY) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for the sync.');
  process.exit(2);
}

const rows = seed.scripts.map((s) => ({
  key: s.key,
  category: s.category,
  title_ar: s.title_ar,
  trigger_hint: s.trigger_hint,
  body_ar: s.body_ar,
  updated_at: new Date().toISOString(),
}));

const res = await fetch(`${SUPABASE_URL}/rest/v1/bot_scripts?on_conflict=key`, {
  method: 'POST',
  headers: {
    apikey: KEY,
    Authorization: `Bearer ${KEY}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=representation',
  },
  body: JSON.stringify(rows),
});

if (!res.ok) {
  console.error(`Upsert failed: HTTP ${res.status} — ${await res.text().catch(() => '')}`);
  process.exit(1);
}
const saved = await res.json().catch(() => []);
console.log(`Synced ${Array.isArray(saved) ? saved.length : 0} script(s) into bot_scripts (is_active preserved).`);
