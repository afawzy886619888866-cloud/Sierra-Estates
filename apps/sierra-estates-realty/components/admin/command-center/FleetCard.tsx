'use client';

import React from 'react';
import { Bot } from 'lucide-react';
import { CcPill, timeAgo } from './ui';
import { fleetStatus } from '@/lib/fleet-status';
import type { BotRunSummary } from '@/lib/bot-run-summary';

/**
 * One fleet card. Extracted from the desk so the status rule can be rendered
 * and proven at a fixed clock instead of described: pass two different `now`
 * values against the same heartbeat and the pill goes from active to stale.
 */

export interface FleetCardProps {
  id: string;
  /** False when system_status holds no row for this bot. */
  registered: boolean;
  lastPulse: string | null;
  /** The status string the row carries (active, idle, error, ...). */
  rawStatus: string | null;
  enabled: boolean;
  stats?: Record<string, unknown> | null;
  /** Per-bot summary of public.bot_runs (has it ever run, ever succeeded). */
  runs?: BotRunSummary | null;
  /** True when the ledger itself could not be read. */
  runsUnavailable?: boolean;
  /** Injectable clock, for tests and for rendering a consistent snapshot. */
  now?: number;
}

/**
 * The run-history line. "Never run" and "unavailable" are different facts and
 * must not collapse into each other: one is a bot that has never worked, the
 * other is a ledger we could not open.
 */
export function runLine(runs: BotRunSummary | null | undefined, unavailable?: boolean): string {
  if (unavailable) return 'Run history unavailable — bot_runs could not be read.';
  if (!runs || runs.total === 0) return 'Never run — no row in bot_runs.';

  const parts = [`${runs.total} run${runs.total === 1 ? '' : 's'}`];
  parts.push(
    runs.lastRunAt ? `last ${runs.lastStatus ?? 'unknown'} ${timeAgo(runs.lastRunAt)}` : 'no timestamp',
  );
  parts.push(runs.lastSuccessAt ? `last success ${timeAgo(runs.lastSuccessAt)}` : 'never completed');
  if (runs.failures > 0) {
    parts.push(
      `${runs.failures} failed${runs.lastFailureAt ? ` (last ${timeAgo(runs.lastFailureAt)})` : ''}`,
    );
  }
  return parts.join(' · ');
}

function num(v: unknown): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : 0;
}

export default function FleetCard({
  id,
  registered,
  lastPulse,
  rawStatus,
  enabled,
  stats,
  runs,
  runsUnavailable,
  now,
}: FleetCardProps) {
  const status = fleetStatus({ registered, lastPulse, rawStatus }, now);

  return (
    <div className="cc-glass p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-gold-400" aria-hidden />
          <p className="text-[0.78rem] font-semibold text-[#f5f3ec]">{id}</p>
        </div>
        <CcPill tone={status.tone}>{status.label}</CcPill>
      </div>
      <p className="mt-2 text-[0.66rem] leading-relaxed text-[#f5f3ec]/40">{status.detail}</p>
      {status.state !== 'unregistered' && (
        <p className="mt-0.5 text-[0.6rem] text-[#f5f3ec]/25">
          Reports {rawStatus ?? 'unknown'}
          {enabled ? '' : ' · disabled'}
        </p>
      )}
      <p className="mt-1 text-[0.62rem] leading-relaxed text-[#f5f3ec]/45">
        {runLine(runs, runsUnavailable)}
      </p>
      {stats && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {num(stats.processedToday) > 0 && (
            <span className="cc-num rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[0.6rem] text-[#f5f3ec]/60">
              {num(stats.processedToday)} today
            </span>
          )}
          {typeof stats.lastWorkflow === 'string' && (
            <span className="rounded-md border border-gold-500/25 bg-gold-500/10 px-1.5 py-0.5 text-[0.6rem] text-gold-300">
              {String(stats.lastWorkflow)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
