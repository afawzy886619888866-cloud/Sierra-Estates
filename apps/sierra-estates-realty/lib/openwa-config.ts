/**
 * Shared OpenWA multi-session gateway config (client + server safe).
 *
 * The gateway itself runs on the owner's PC (local worker, port 2785) and
 * reaches the deployed cloud admin through a cloudflared tunnel whose URL is
 * stored in WHATSAPP_API_URL. Active 5-line pool: line-4 currently holds VIP
 * (+201092048333, paired 2026-12-18), one 011 line is clients-only, and three
 * 010 lines are owners/scraping.
 */
export const OPENWA_PORT = 2785;

export const DEFAULT_OPENWA_SESSIONS = ['line-1', 'line-2', 'line-3', 'line-4', 'line-6'] as const;

export type WhatsAppLineRole = 'vip' | 'clients' | 'owners';

export const VIP_LINE_ID = 'line-4';
export const VIP_PHONE_DIGITS = '201092048333';

/** Classify a line strictly from its session ID and live paired phone (never guesses). */
export function getLineRole(id: string, phone?: string | null): WhatsAppLineRole {
  const digits = String(phone || '').replace(/\D/g, '');
  if (id === VIP_LINE_ID || digits.endsWith('1092048333')) {
    return 'vip';
  }
  if (/^(?:20)?0?11\d{8}$/.test(digits)) {
    return 'clients';
  }
  return 'owners';
}

/** Auto round-robin owner outreach must never use VIP or 011 client lines. */
export function isLineAllowedForOwnerAuto(id: string, phone?: string | null): boolean {
  return getLineRole(id, phone) === 'owners';
}

/** Parse OPENWA_SESSION_IDS (comma-separated) with the 5-line default. */
export function parseOpenwaSessions(env?: string | null): string[] {
  const list = String(env ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : [...DEFAULT_OPENWA_SESSIONS];
}
