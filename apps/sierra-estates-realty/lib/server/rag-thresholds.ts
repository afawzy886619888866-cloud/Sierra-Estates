/**
 * SIERRA ESTATES 3.0 — RAG RETRIEVAL THRESHOLD GATE (pure logic, no I/O)
 *
 * Shared by three consumers so the gate math lives in exactly one place:
 *  - lib/server/rag-harness.ts (aggregates the report, re-exports for tests)
 *  - scripts/check-thresholds.ts (CLI exit-code gate: `rag:check --rag-report <file>`)
 *  - __tests__/rag-harness.test.ts (regression tests for the pass/fail/skip rules)
 *
 * Honesty contract (§21): an unconfigured report can never "pass" — the gate
 * reports `skip` with the blocker so CI without secrets is transparently
 * skipped, while `--strict` consumers may treat skip as failure.
 */

export type RagGateStatus = 'pass' | 'fail' | 'skip';

export interface RagThresholds {
  /** Minimum acceptable recall@5 across the golden set (0..1). */
  minRecallAt5: number;
  /** Minimum acceptable mean reciprocal rank of the first correct compound (0..1). */
  minMrr: number;
  /** Minimum golden-set size — protects the suite itself from shrinking. */
  minScenarios: number;
}

export const RAG_DEFAULT_THRESHOLDS: RagThresholds = {
  minRecallAt5: 0.85,
  minMrr: 0.6,
  minScenarios: 12,
};

/** Minimal shape of a harness report the gate needs (structurally compatible). */
export interface RagGateReport {
  configured: boolean;
  blocker?: string;
  accuracy?: number;
  mrr?: number;
  scenarioCount?: number;
}

export interface RagGateResult {
  status: RagGateStatus;
  failures: string[];
}

function fmt(n: number | undefined): string {
  return n === undefined ? 'n/a' : Number(n).toFixed(4);
}

/**
 * Evaluate a harness report against thresholds.
 *  - unconfigured report → status 'skip' (blocker surfaced, never a fake pass);
 *  - any threshold breach (or missing metric on a configured report) → 'fail';
 *  - otherwise → 'pass'.
 */
export function evaluateRagThresholds(
  report: RagGateReport,
  thresholds: Partial<RagThresholds> = {},
): RagGateResult {
  const limits: RagThresholds = { ...RAG_DEFAULT_THRESHOLDS, ...thresholds };

  if (!report?.configured) {
    return {
      status: 'skip',
      failures: [report?.blocker || 'RAG harness report is not configured (no retrieval was evaluated).'],
    };
  }

  const failures: string[] = [];
  const accuracy = typeof report.accuracy === 'number' ? report.accuracy : undefined;
  const mrr = typeof report.mrr === 'number' ? report.mrr : undefined;
  const scenarioCount =
    typeof report.scenarioCount === 'number' ? report.scenarioCount : undefined;

  if (accuracy === undefined || mrr === undefined || scenarioCount === undefined) {
    failures.push('Configured report is missing required metrics (accuracy/mrr/scenarioCount) — refusing to pass an incomplete evaluation.');
  }
  if (accuracy !== undefined && accuracy < limits.minRecallAt5) {
    failures.push(`recall@5 ${fmt(accuracy)} < minimum ${fmt(limits.minRecallAt5)}`);
  }
  if (mrr !== undefined && mrr < limits.minMrr) {
    failures.push(`MRR ${fmt(mrr)} < minimum ${fmt(limits.minMrr)}`);
  }
  if (scenarioCount !== undefined && scenarioCount < limits.minScenarios) {
    failures.push(`golden set has ${scenarioCount} scenarios < required ${limits.minScenarios} — expand, never shrink, the suite`);
  }

  return { status: failures.length === 0 ? 'pass' : 'fail', failures };
}
