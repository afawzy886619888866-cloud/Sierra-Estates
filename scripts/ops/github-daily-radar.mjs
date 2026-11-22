#!/usr/bin/env node
'use strict';

/**
 * Sierra Estates — Daily GitHub Radar ($0 Free OSS Scanner)
 * ─────────────────────────────────────────────────────────────────────────
 * Searches public GitHub repositories for recent, permissively licensed ($0)
 * tooling, Cloudflare/Next.js optimizations, Supabase pgvector RAG benchmarks,
 * and AI agent skills relevant to Sierra Estates.
 *
 * Output:
 *  - .state/github-daily-radar-latest.json
 *  - Supabase `public.unified_memory` (id: `harness-engineer:github_daily_radar_latest`)
 *    unless `--dry-run` is passed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

const FREE_OSS_LICENSES = new Set(['MIT', 'Apache-2.0', 'BSD-3-Clause', 'BSD-2-Clause', 'ISC']);

const RADAR_QUERIES = [
  {
    query: 'cloudflare workers nextjs opennextjs stars:>15',
    topic: 'cloudflare-workers-nextjs',
    whyForSierra: 'Free-tier Cloudflare Workers bundle/cold-start & OpenNext runtime improvements',
  },
  {
    query: 'supabase pgvector hybrid rag evaluation stars:>20',
    topic: 'supabase-pgvector-rag',
    whyForSierra: 'Zero-cost hybrid vector + FTS retrieval and RAG benchmark evaluation helpers',
  },
  {
    query: 'ai agent skills mcp memory stars:>25',
    topic: 'ai-agent-skills-mcp',
    whyForSierra: 'Shared multi-agent memory patterns, MCP tools, and reusable SKILL.md modules',
  },
  {
    query: 'arabic nlp real estate OR whatsapp automation stars:>15',
    topic: 'arabic-whatsapp-proptech',
    whyForSierra: 'Arabic dialect parsing & resilient WhatsApp ingestion automation',
  },
];

function loadEnvSafe() {
  const envPaths = [
    path.join(ROOT_DIR, '.env.local'),
    path.join(ROOT_DIR, '.env'),
  ];
  for (const p of envPaths) {
    if (!fs.existsSync(p)) continue;
    const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+)$/);
      if (!m) continue;
      if (!(m[1] in process.env)) {
        process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
      }
    }
  }
}

function scoreRepo(stars, pushedAt, topic) {
  const ageDays = pushedAt ? Math.max(0, (Date.now() - Date.parse(pushedAt)) / 86400_000) : 120;
  const recencyBonus = Math.max(0, 120 - ageDays) * 2;
  const topicBonus = topic === 'cloudflare-workers-nextjs' || topic === 'supabase-pgvector-rag' ? 40 : 20;
  return Math.round(Math.log10(Math.max(10, stars)) * 100 + recencyBonus + topicBonus);
}

async function fetchTopic(spec, sinceDate, githubToken) {
  const q = encodeURIComponent(`${spec.query} pushed:>=${sinceDate}`);
  const url = `https://api.github.com/search/repositories?q=${q}&sort=updated&order=desc&per_page=8`;
  const baseHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'sierra-estates-github-daily-radar/1.0',
  };
  let res = await fetch(url, {
    headers: {
      ...baseHeaders,
      ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
    },
    signal: AbortSignal.timeout(12_000),
  });
  if ((res.status === 401 || res.status === 403) && githubToken) {
    res = await fetch(url, {
      headers: baseHeaders,
      signal: AbortSignal.timeout(12_000),
    });
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${spec.topic}`);
  }
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

async function main() {
  loadEnvSafe();
  const dryRun = process.argv.includes('--dry-run');
  const githubToken = process.env.GITHUB_TOKEN?.trim() || '';
  const sinceDate = new Date(Date.now() - 120 * 86400_000).toISOString().slice(0, 10);

  let fetchedCount = 0;
  const errors = [];
  const candidates = new Map();

  for (const spec of RADAR_QUERIES) {
    try {
      const items = await fetchTopic(spec, sinceDate, githubToken);
      fetchedCount += items.length;
      for (const repo of items) {
        const spdx = repo?.license?.spdx_id || '';
        if (!FREE_OSS_LICENSES.has(spdx)) continue;
        const fullName = String(repo.full_name || '').trim();
        if (!fullName || candidates.has(fullName)) continue;
        const stars = Number(repo.stargazers_count || 0);
        const pushedAt = String(repo.pushed_at || '');
        candidates.set(fullName, {
          fullName,
          url: String(repo.html_url || ''),
          description: String(repo.description || '').slice(0, 220),
          stars,
          license: spdx,
          pushedAt,
          topic: spec.topic,
          whyForSierra: spec.whyForSierra,
          costTier: '$0 OSS',
          relevanceScore: scoreRepo(stars, pushedAt, spec.topic),
        });
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  const curated = Array.from(candidates.values())
    .sort((a, b) => b.relevanceScore - a.relevanceScore || b.stars - a.stars)
    .slice(0, 12);

  const scannedAt = new Date().toISOString();
  const snapshot = {
    costTier: '$0 OSS',
    scannedAt,
    sinceDate,
    fetched: fetchedCount,
    curatedCount: curated.length,
    errors,
    items: curated,
  };

  let savedLocal = false;
  const stateDir = path.join(ROOT_DIR, '.state');
  const localOutPath = path.join(stateDir, 'github-daily-radar-latest.json');
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(localOutPath, JSON.stringify(snapshot, null, 2), 'utf8');
    savedLocal = true;
  } catch (err) {
    errors.push(`local_write: ${err instanceof Error ? err.message : String(err)}`);
  }

  let savedSupabase = false;
  let supabaseError = null;
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!dryRun && supabaseUrl && serviceKey && curated.length > 0) {
    try {
      const expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString();
      const row = {
        id: 'harness-engineer:github_daily_radar_latest',
        agent_id: 'harness-engineer',
        category: 'github_radar',
        key: 'github_daily_radar_latest',
        source: 'scripts/ops/github-daily-radar.mjs',
        ttl_seconds: 7 * 86400,
        expires_at: expiresAt,
        updated_at: scannedAt,
        value: snapshot,
      };
      const res = await fetch(`${supabaseUrl}/rest/v1/unified_memory?on_conflict=id`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(row),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        supabaseError = `HTTP ${res.status} ${body.slice(0, 160)}`;
      } else {
        savedSupabase = true;
      }
    } catch (err) {
      supabaseError = err instanceof Error ? err.message : String(err);
    }
  } else if (dryRun) {
    supabaseError = 'skipped_dry_run';
  } else if (!supabaseUrl || !serviceKey) {
    supabaseError = 'supabase_credentials_missing';
  }

  const summary = {
    ok: curated.length > 0 || errors.length < RADAR_QUERIES.length,
    fetched: fetchedCount,
    curated: curated.length,
    savedLocal,
    savedSupabase,
    ...(supabaseError ? { supabaseError } : {}),
    ...(errors.length ? { errors } : {}),
    topRepos: curated.slice(0, 5).map((r) => `${r.fullName} (${r.stars}★, ${r.license})`),
  };

  console.log(JSON.stringify(summary));
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
