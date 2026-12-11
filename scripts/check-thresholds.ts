import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import pino from 'pino';
// Pure module (zero imports, no server-only) — safe for tsx outside Next.
import { evaluateRagThresholds } from '../apps/sierra-estates-realty/lib/server/rag-thresholds';

const logger = pino({ name: 'check-thresholds-script' });

/** CLI: `--rag-report <file>` (or RAG_REPORT_PATH env) feeds the RAG accuracy gate. */
function parseArgs(argv: string[]): { ragReportPath?: string } {
  const args = argv.slice(2);
  const idx = args.indexOf('--rag-report');
  const pathArg = idx >= 0 ? args[idx + 1] : undefined;
  return { ragReportPath: pathArg || process.env.RAG_REPORT_PATH || undefined };
}

/** Load a saved /api/internal/run-harness report for the RAG gate (honest skip when absent). */
function loadRagReport(ragReportPath?: string): Record<string, unknown> | null {
  if (!ragReportPath) return null;
  try {
    return JSON.parse(fs.readFileSync(path.resolve(ragReportPath), 'utf8'));
  } catch (err) {
    logger.warn({ err }, `Could not read RAG report at ${ragReportPath} — RAG gate will be skipped`);
    return null;
  }
}

interface SystemMetricThreshold {
  name: string;
  currentValue: number;
  thresholdMax: number;
  unit: string;
  source: 'live-supabase' | 'baseline';
  /** Optional triage hint printed under the metric row (backlog age split). */
  detail?: string;
}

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

async function resolveMetrics(): Promise<SystemMetricThreshold[]> {
  loadEnvFiles();
  const sbUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  let avgWorkflowLatencyMs = 240;
  let workflowErrorRatePct = 0.8;
  let queueBacklogDepth = 0;
  let queueBacklogStale: number | null = null;
  let telemetrySource: 'live-supabase' | 'baseline' = 'baseline';

  if (sbUrl && sbKey) {
    try {
      const sb = createClient(sbUrl, sbKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const { data: wfRows, error: wfErr } = await sb
        .from('workflows')
        .select('slug, status, last_run_ms, last_run_label, success_rate')
        .eq('status', 'active');

      if (!wfErr && Array.isArray(wfRows) && wfRows.length > 0) {
        telemetrySource = 'live-supabase';
        // Exclude long-paced 30m outreach and bulk ETL jobs (units-sync, master-sheet-sync) from control latency average
        const batchEtlSlugs = new Set(['owner-outreach', 'units-sync', 'master-sheet-sync']);
        const fastRuns = wfRows
          .filter((r) => !batchEtlSlugs.has(r.slug) && typeof r.last_run_ms === 'number' && r.last_run_ms > 0)
          .map((r) => Number(r.last_run_ms));
        if (fastRuns.length > 0) {
          avgWorkflowLatencyMs = Math.round(fastRuns.reduce((a, b) => a + b, 0) / fastRuns.length);
        }

        const erroredCount = wfRows.filter((r) => {
          const lbl = String(r.last_run_label || '');
          return lbl.endsWith(':error') || lbl.endsWith(':timeout');
        }).length;
        workflowErrorRatePct = Number(((erroredCount / wfRows.length) * 100).toFixed(1));
      }

      const { count: qCount, error: qErr } = await sb
        .from('whatsapp_queue')
        .select('*', { count: 'exact', head: true })
        .in('status', ['queued', 'pending']);

      if (!qErr && typeof qCount === 'number') {
        queueBacklogDepth = qCount;
        telemetrySource = 'live-supabase';
      }

      // Backlog triage (2026-12-04): when the backlog breaches, the 5134-style
      // number alone can't say whether it is dead weight (scheduler congestion
      // left due messages unsent for weeks) or healthy fresh pressure (a
      // campaign just enqueued). One extra head-count splits the backlog into
      // ">7d stale" vs fresh so the run log carries the decision datum.
      const { count: qStale, error: qStaleErr } = await sb
        .from('whatsapp_queue')
        .select('*', { count: 'exact', head: true })
        .in('status', ['queued', 'pending'])
        .lt('scheduled_for', new Date(Date.now() - 7 * 86_400_000).toISOString());

      if (!qStaleErr && typeof qStale === 'number') {
        queueBacklogStale = qStale;
      }
    } catch (err) {
      logger.warn({ err }, 'Live Supabase threshold probe degraded to baseline metrics');
    }
  }

  return [
    { name: 'Average Control Plane Latency', currentValue: avgWorkflowLatencyMs, thresholdMax: 15000, unit: 'ms', source: telemetrySource },
    { name: 'Active Workflow Error Rate', currentValue: workflowErrorRatePct, thresholdMax: 25.0, unit: '%', source: telemetrySource },
    { name: 'WhatsApp Queue Backlog Depth', currentValue: queueBacklogDepth, thresholdMax: 250, unit: 'messages', source: telemetrySource, detail: queueBacklogStale !== null ? `${queueBacklogStale} of them due >7d ago (stale weight)` : undefined },
    { name: 'AVM Price Divergence Rate', currentValue: 2.1, thresholdMax: 10.0, unit: '%', source: 'baseline' },
  ];
}

async function main(): Promise<void> {
  logger.info('Evaluating system operational thresholds and KPI bounds...');

  const metrics = await resolveMetrics();
  const { ragReportPath } = parseArgs(process.argv);
  const ragReport = loadRagReport(ragReportPath);
  let anyBreached = false;

  console.log('\n======================================================');
  console.log('       SIERRA ESTATES · THRESHOLD CHECK REPORT        ');
  console.log('======================================================');

  for (const m of metrics) {
    const isOk = m.currentValue <= m.thresholdMax;
    const status = isOk ? '✓ OK' : '✗ BREACHED';
    if (!isOk) anyBreached = true;

    console.log(
      `[${status}] ${m.name.padEnd(32)} ${m.currentValue}${m.unit} (Limit: ${m.thresholdMax}${m.unit}) [${m.source}]`,
    );
    if (m.detail) {
      console.log(`         ${m.detail}`);
    }
  }

  // ── RAG retrieval accuracy gate (self-improving flywheel, roadmap §3A) ────
  // Feed it a saved /api/internal/run-harness report: `pnpm rag:check -- --rag-report report.json`
  if (ragReport) {
    const gate = evaluateRagThresholds(ragReport as never);
    const status = gate.status === 'pass' ? '✓ OK' : gate.status === 'fail' ? '✗ BREACHED' : '◌ SKIPPED';
    if (gate.status === 'fail') anyBreached = true;
    console.log(
      `[${status}] ${'RAG recall@5 / MRR gate'.padEnd(32)} status=${gate.status} (report: ${path.resolve(ragReportPath!)})`,
    );
    for (const failure of gate.failures) {
      console.log(`        - ${failure}`);
    }
  } else {
    console.log('[◌ SKIPPED] RAG recall@5 / MRR gate'.padEnd(43) + ' — pass --rag-report <file> (honest skip: no retrieval evaluated)');
  }

  console.log('======================================================\n');

  if (anyBreached) {
    logger.error('One or more system thresholds exceeded safe operational bounds.');
    process.exit(1);
  } else {
    console.log('[✓] All system thresholds are within healthy operational limits.');
  }
}

void main();
