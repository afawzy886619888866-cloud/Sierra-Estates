/**
 * Shared OpenWA multi-session gateway config (client + server safe).
 *
 * The gateway itself runs on the owner's PC (local worker, port 2785) and
 * reaches the deployed cloud admin through a cloudflared tunnel whose URL is
 * stored in WHATSAPP_API_URL. The active line pool is set by
 * OPENWA_SESSION_IDS; the default matches the 4 physical SIM lines.
 */
export const OPENWA_PORT = 2785;

export const DEFAULT_OPENWA_SESSIONS = ['line-1', 'line-2', 'line-3', 'line-4'] as const;

/** Parse OPENWA_SESSION_IDS (comma-separated) with the 4-line default. */
export function parseOpenwaSessions(env?: string | null): string[] {
  const list = String(env ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : [...DEFAULT_OPENWA_SESSIONS];
}
