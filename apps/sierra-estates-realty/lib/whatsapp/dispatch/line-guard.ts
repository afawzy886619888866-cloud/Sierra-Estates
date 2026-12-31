/**
 * Line guard — line-2 is Leila's inbound sales line and is never a dispatch line.
 *
 * WHY (owner instruction 2026-12-31): line-2 answers clients who wrote to the
 * agency. If the dispatcher started pumping outbound volume through it, that
 * number would be reported and banned, and the agency would lose the inbox its
 * leads arrive on. So the line is refused in one place, loudly, before anything
 * is queued: a wrong configuration throws instead of quietly sending.
 */

export const DISPATCH_LINE_ENV = 'DISPATCH_WHATSAPP_LINE';
export const DEFAULT_DISPATCH_LINE = 'line-3';

/** Leila's inbound sales line. Never a dispatch line, under any spelling. */
export const FORBIDDEN_DISPATCH_LINES = ['line-2'] as const;

export class ForbiddenDispatchLineError extends Error {
  readonly code = 'forbidden_dispatch_line';
  constructor(readonly line: string) {
    super(
      `line-2 is Leila's inbound sales line and is never a dispatch line (got "${line}"). ` +
        `Set ${DISPATCH_LINE_ENV} to a dispatch line such as ${DEFAULT_DISPATCH_LINE}.`,
    );
    this.name = 'ForbiddenDispatchLineError';
  }
}

/** "line-2", "Line 2", "LINE_2", "line2" and "2" all name the same line. */
function canonicalLine(line: string): string {
  const compact = line.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^\d+$/.test(compact)) return `line${compact}`;
  return compact;
}

export function isForbiddenDispatchLine(line: string | null | undefined): boolean {
  if (typeof line !== 'string' || !line.trim()) return false;
  const canonical = canonicalLine(line);
  return FORBIDDEN_DISPATCH_LINES.some((forbidden) => canonicalLine(forbidden) === canonical);
}

/**
 * The one place a dispatch line is decided. An explicit request wins over the
 * environment, and both are refused when they name line-2.
 */
export function resolveDispatchLine(
  requested?: string | null,
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = (env[DISPATCH_LINE_ENV] ?? '').trim();

  // A configured line-2 is a configuration fault, not a request fault: throw even
  // when the caller asked for a different line, so the misconfiguration is fixed.
  if (isForbiddenDispatchLine(configured)) {
    throw new ForbiddenDispatchLineError(configured);
  }

  const candidate = (requested ?? '').trim() || configured || DEFAULT_DISPATCH_LINE;
  if (isForbiddenDispatchLine(candidate)) {
    throw new ForbiddenDispatchLineError(candidate);
  }
  return candidate;
}

/** The daily send cap. Non-numeric or non-positive configuration falls back to 50. */
export const DISPATCH_DAILY_CAP_ENV = 'DISPATCH_DAILY_CAP';
export const DEFAULT_DISPATCH_DAILY_CAP = 50;

export function resolveDailyCap(env: Record<string, string | undefined> = process.env): number {
  const raw = Number.parseInt(String(env[DISPATCH_DAILY_CAP_ENV] ?? ''), 10);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_DISPATCH_DAILY_CAP;
  return raw;
}
