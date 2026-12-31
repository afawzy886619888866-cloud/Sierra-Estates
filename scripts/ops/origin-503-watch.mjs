#!/usr/bin/env node
/**
 * ORIGIN 503 WATCH — turn "intermittent" into a rate.
 *
 * WHY (2026-12-30). The origin has been answering 503 on a fraction of requests
 * for days: serialised probes a second apart gave 503,200,200,503,200,503, and
 * the same unit page answers 200 now and non-200 four minutes later with no
 * deploy in between. Nobody could say whether that is 2% or 20%, so nobody could
 * tell a fix from a lucky window. This is the instrument: a fixed series of
 * requests over a continuous window, with the failure rate, the p95 and every
 * failing request named.
 *
 * It reads only public endpoints and changes nothing.
 *
 * Run:
 *   node scripts/ops/origin-503-watch.mjs \
 *     [--url /api/health --url /properties ...] \
 *     [--requests 30] [--interval-ms 2000] [--threshold-pct 0] \
 *     [--base https://sierra-estates.net] [--json]
 *
 * Exit: 0 under threshold · 1 at or above it · 2 could not run.
 *
 * Read the threshold as a budget, not a target: the origin should answer 0% 5xx.
 * Anything above zero is the defect this watches for; raise it only to stop a
 * noisy lane from paging, and say why in the workflow that runs it.
 */

const args = process.argv.slice(2);
const many = (name) => args.reduce((out, a, i) => (a === name && args[i + 1] ? [...out, args[i + 1]] : out), []);
const one = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BASE = one('--base', 'https://sierra-estates.net').replace(/\/+$/, '');
const PATHS = many('--url');
const REQUESTS = Math.max(1, Number(one('--requests', '30')));
const INTERVAL_MS = Math.max(0, Number(one('--interval-ms', '2000')));
const THRESHOLD = Number(one('--threshold-pct', '0'));
const AS_JSON = args.includes('--json');

const TARGETS = PATHS.length ? PATHS : ['/api/health', '/properties', '/'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : 0);

async function main() {
  const started = new Date();
  const samples = [];
  for (let i = 0; i < REQUESTS; i++) {
    for (const path of TARGETS) {
      const t0 = Date.now();
      let status = 0;
      let note = '';
      try {
        const res = await fetch(`${BASE}${path}${path.includes('?') ? '&' : '?'}probe=${i}`, {
          headers: { 'cache-control': 'no-cache' },
          signal: AbortSignal.timeout(30000),
        });
        status = res.status;
        await res.arrayBuffer().catch(() => {});
      } catch (err) {
        note = err instanceof Error ? err.message : String(err);
      }
      samples.push({ at: new Date().toISOString(), path, status, ms: Date.now() - t0, note });
    }
    if (i < REQUESTS - 1 && INTERVAL_MS) await sleep(INTERVAL_MS);
  }

  const total = samples.length;
  const is5xx = (s) => s.status >= 500 || s.status === 0;
  const failures = samples.filter(is5xx);
  const slowest = [...samples].sort((a, b) => b.ms - a.ms);
  const p95 = slowest[Math.min(total - 1, Math.floor(total * 0.05))]?.ms ?? 0;
  const rate = pct(failures.length, total);

  const report = {
    base: BASE,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    windowSeconds: Math.round((Date.now() - started.getTime()) / 1000),
    requests: total,
    failures: failures.length,
    failureRatePct: rate,
    thresholdPct: THRESHOLD,
    p95Ms: p95,
    slowestMs: slowest[0]?.ms ?? 0,
    byStatus: samples.reduce((acc, s) => { const k = String(s.status || 'network'); acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
    failureSample: failures.slice(0, 20),
    overThreshold: rate >= THRESHOLD && failures.length > 0,
  };

  if (AS_JSON) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[origin-503-watch] ${total} requests over ${report.windowSeconds}s to ${BASE}`);
    console.log(`[origin-503-watch] status mix ${JSON.stringify(report.byStatus)} · 5xx ${rate}% (threshold ${THRESHOLD}%) · p95 ${p95}ms · slowest ${report.slowestMs}ms`);
    for (const f of failures.slice(0, 10)) {
      console.log(`[origin-503-watch]   ${f.status || 'network'} ${f.path} ${f.ms}ms ${f.note}`);
    }
  }

  if (failures.length === 0) {
    console.log('[origin-503-watch] clean: no 5xx and no dropped request in this window');
    process.exit(0);
  }
  if (report.overThreshold) {
    console.error(`[origin-503-watch] ALERT: ${failures.length}/${total} requests failed (${rate}% >= ${THRESHOLD}%)`);
    process.exit(1);
  }
  console.log(`[origin-503-watch] ${failures.length} failure(s) seen, below the ${THRESHOLD}% threshold`);
  process.exit(0);
}

main().catch((err) => {
  console.error(`[origin-503-watch] could not run: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
});
