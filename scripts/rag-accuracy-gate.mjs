#!/usr/bin/env node
/**
 * RAG ACCURACY GATE BRIDGE — closes the loop between the live evaluation
 * harness and the rag:check threshold gate.
 *
 * Before this script the accuracy gate (`pnpm rag:check`) sat in honest-skip
 * mode forever: it consumes a saved /api/internal/run-harness report file,
 * and nothing in the fleet produced one. This bridge:
 *
 *   1. POSTs to the live harness endpoint with the internal shared secret
 *      (`x-sbr-secret-key`, same gate as every other internal automation).
 *   2. Writes the RAG portion of the report to RAG_REPORT_PATH in the exact
 *      shape `evaluateRagThresholds` consumes ({configured, accuracy, mrr,
 *      scenarioCount, ...}).
 *   3. Runs scripts/check-thresholds.ts against that file and exits with the
 *      gate's verdict — a real accuracy breach fails the daily workflow, not
 *      just a log line.
 *
 * Honesty contract (§21): a configured:false harness result is written as an
 * unconfigured report and the script exits 0 — the gate then 'skip's and the
 * blocker is surfaced, never a fabricated pass. Transport/auth failures exit 1.
 *
 * Env: RAG_HARNESS_ENDPOINT (default https://sierra-estates.net/api/internal/run-harness),
 *      RAG_REPORT_PATH (default apps/sierra-estates-realty/rag-report.json),
 *      SBR_SECRET_KEY (from the environment or workflows/.env on the runner).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HARNESS_ENDPOINT = process.env.RAG_HARNESS_ENDPOINT
  || 'https://sierra-estates.net/api/internal/run-harness';
const REPORT_PATH = process.env.RAG_REPORT_PATH
  || path.join(REPO_ROOT, 'apps', 'sierra-estates-realty', 'rag-report.json');

function log(msg) {
  console.log(`[rag-accuracy-gate] ${new Date().toISOString()} ${msg}`);
}

function loadEnvFiles() {
  for (const rel of ['.env.local', '.env', 'workflows/.env']) {
    const full = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(full)) continue;
    for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m || process.env[m[1]]) continue;
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

/** Extract only what the threshold gate consumes — keep the report small. */
function extractGateReport(harnessJson) {
  const rag = harnessJson.ragRetrieval || {};
  return {
    configured: Boolean(rag.configured),
    ...(rag.configured
      ? {
          accuracy: typeof rag.accuracy === 'number' ? rag.accuracy : undefined,
          mrr: typeof rag.mrr === 'number' ? rag.mrr : undefined,
          scenarioCount: typeof rag.scenarioCount === 'number' ? rag.scenarioCount : undefined,
          model: rag.model,
          recallAt5: rag.recallAt5,
          passedCount: rag.passedCount,
          p95LatencyMs: rag.p95LatencyMs,
        }
      : { blocker: rag.blocker || 'harness reported configured:false' }),
    ranAt: harnessJson.executedAt || new Date().toISOString(),
    deepseekOverallScore: harnessJson?.report?.overallScore,
  };
}

function runThresholdGate(reportPath) {
  return new Promise((resolve) => {
    const tsxCli = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const gateScript = path.join(REPO_ROOT, 'scripts', 'check-thresholds.ts');
    const child = spawn(
      process.execPath,
      [tsxCli, '--conditions', 'react-server', gateScript, '--rag-report', reportPath],
      { cwd: REPO_ROOT, env: process.env, stdio: ['ignore', 'inherit', 'inherit'] }
    );
    const killer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already dead */ }
    }, 120000);
    child.on('exit', (code) => { clearTimeout(killer); resolve(code ?? 1); });
    child.on('error', (e) => { clearTimeout(killer); log(`gate spawn failed: ${e.message}`); resolve(1); });
  });
}

async function main() {
  loadEnvFiles();
  const secret = process.env.SBR_SECRET_KEY;
  if (!secret) {
    log('BLOCKER: SBR_SECRET_KEY not configured — cannot authenticate to the internal harness endpoint.');
    process.exit(1);
  }

  let res;
  try {
    res = await fetch(HARNESS_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sbr-secret-key': secret },
      signal: AbortSignal.timeout(240000),
    });
  } catch (err) {
    log(`BLOCKER: harness endpoint unreachable (${HARNESS_ENDPOINT}): ${err.message}`);
    process.exit(1);
  }

  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 300);
    log(`BLOCKER: harness endpoint returned HTTP ${res.status}: ${body}`);
    process.exit(1);
  }

  const harnessJson = await res.json().catch(() => null);
  if (!harnessJson || harnessJson.success === false) {
    log(`BLOCKER: harness returned an error payload: ${JSON.stringify(harnessJson).slice(0, 300)}`);
    process.exit(1);
  }

  const gateReport = extractGateReport(harnessJson);
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(gateReport, null, 2)}\n`);
  log(
    gateReport.configured
      ? `report saved: ${REPORT_PATH} (accuracy=${gateReport.accuracy}, mrr=${gateReport.mrr}, scenarios=${gateReport.scenarioCount})`
      : `UNCONFIGURED report saved: ${REPORT_PATH} (${gateReport.blocker}) — gate will skip honestly, blocker surfaced`
  );

  const verdict = await runThresholdGate(REPORT_PATH);
  log(`rag:check verdict exit=${verdict}`);
  process.exit(verdict);
}

main();
