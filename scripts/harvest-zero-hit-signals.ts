/**
 * SIERRA ESTATES 3.0 — ZERO-HIT SIGNAL HARVESTER (flywheel step 2)
 *
 * Reads the rag-zero-hit observations that step 1 wrote into the Super Broker
 * Memory spine, aggregates demand through the compound gazetteer, and turns
 * repeated unanswered demand into durable `insight` entries the whole
 * operation recalls before acting (lib/memory/broker-soul.ts).
 *
 * Usage:
 *   pnpm rag:harvest            # dry-run: print the demand report, write nothing
 *   pnpm rag:harvest -- --write # persist one insight per compound with >= MIN_INSIGHT_COUNT signals
 *
 * Honesty (§21): the report states exactly what was parsed; entries that no
 * longer match the capture format are counted, never silently dropped.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import {
  aggregateZeroHitSignals,
  insightContent,
  type ZeroHitMemoryEntry,
} from '../apps/sierra-estates-realty/lib/server/rag-signal-harvest';

const MIN_INSIGHT_COUNT = 2;

function loadEnvFiles(): void {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(scriptDir, '..');
  for (const rel of ['.env.local', '.env', 'workflows/.env']) {
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) continue;
    for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m || process.env[m[1]]) continue;
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

async function main(): Promise<void> {
  loadEnvFiles();
  const writeMode = process.argv.slice(2).includes('--write');
  const sbUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!sbUrl || !sbKey) {
    console.error(JSON.stringify({ ok: false, error: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured — cannot read the memory spine.' }));
    process.exit(1);
  }

  const sb = createClient(sbUrl, sbKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb
    .from('broker_memory_entries')
    .select('id, content, subject, metadata, created_at')
    .eq('agent', 'rag-zero-hit')
    .eq('kind', 'observation')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) {
    console.error(JSON.stringify({ ok: false, error: `broker_memory_entries read failed: ${error.message}` }));
    process.exit(1);
  }

  const entries = (data ?? []) as ZeroHitMemoryEntry[];
  const report = aggregateZeroHitSignals(entries);
  const dayIso = new Date().toISOString().slice(0, 10);

  let insightsWritten = 0;
  if (writeMode) {
    const { soulRemember } = await import('../apps/sierra-estates-realty/lib/memory/broker-soul');
    for (const bucket of report.demandByCompound) {
      if (bucket.count < MIN_INSIGHT_COUNT) continue;
      const result = await soulRemember({
        agent: 'rag-zero-hit-harvester',
        kind: 'insight',
        scope: 'global',
        subject: `zero-hit-demand:${bucket.label}`,
        content: insightContent(bucket, dayIso),
        importance: bucket.count >= 5 ? 4 : 3,
        confidence: 0.85,
        source: 'scripts/harvest-zero-hit-signals',
        metadata: { label: bucket.label, zone: bucket.zone, count: bucket.count, day: dayIso },
      });
      if (result.ok) insightsWritten += 1;
    }
  }

  console.log(JSON.stringify({ ok: true, writeMode, insightsWritten, ...report }, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: (err as Error)?.message }));
  process.exit(1);
});
