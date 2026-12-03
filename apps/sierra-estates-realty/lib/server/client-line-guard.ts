/**
 * Client-line guard.
 *
 * Policy (Ahmed, voice 39491180, Nov 30): messages to CLIENTS leave from ONE
 * WhatsApp line only (the line ending 700). The other lines are owner/broker
 * facing only. The line is set with WHATSAPP_CLIENT_SESSION (gateway session
 * name, e.g. "line-5"). Nothing is hard-coded: if it is not set, client
 * messages fail closed instead of falling back to the round-robin pool.
 *
 * A job is a "client" job when its purpose starts with "client-".
 */

export const CLIENT_PURPOSE_PREFIX = 'client-';

export function isClientPurpose(purpose: string | null | undefined): boolean {
  return String(purpose ?? '').startsWith(CLIENT_PURPOSE_PREFIX);
}

export function clientSessionName(env: NodeJS.ProcessEnv = process.env): string {
  return String(env.WHATSAPP_CLIENT_SESSION ?? '').trim();
}

export interface SessionChoice {
  /** Sessions the send may use. Undefined = keep the gateway default. */
  sessions?: string[];
  /** Set when the job must NOT be sent (fail closed). */
  error?: string;
}

/**
 * @param purpose  queue job purpose
 * @param pool     configured pool (system_config gatewaySessions), may be empty
 */
export function chooseSessions(
  purpose: string | null | undefined,
  pool: string[] | undefined,
  env: NodeJS.ProcessEnv = process.env,
): SessionChoice {
  const client = clientSessionName(env);
  if (isClientPurpose(purpose)) {
    if (!client) return { error: 'client_line_not_configured (set WHATSAPP_CLIENT_SESSION)' };
    return { sessions: [client] };
  }
  // Owner/broker traffic: never ride the client line.
  const base = (pool && pool.length
    ? pool
    : String(env.OPENWA_SESSION_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  if (!client) return { sessions: pool && pool.length ? pool : undefined };
  const filtered = base.filter((s) => s !== client);
  return { sessions: filtered.length ? filtered : undefined };
}
