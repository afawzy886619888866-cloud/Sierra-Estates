import 'server-only';
import crypto from 'node:crypto';
import { getRecord, upsertRecord } from '@sierra-estates/db';
import { safeEqualStr } from '@/lib/server/agent-forward';

const KEY = 'whatsapp_agent_token';

interface StoredHash {
  salt: string;
  hash: string;
  updatedAt: string;
}

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,200}$/;

function scryptHex(token: string, salt: string): string {
  return crypto.scryptSync(token, salt, 32).toString('hex');
}

/** Stores only a salted scrypt hash of the token (never the token itself). */
export async function saveAgentToken(token: string): Promise<void> {
  const salt = crypto.randomBytes(16).toString('hex');
  const value: StoredHash = { salt, hash: scryptHex(token, salt), updatedAt: new Date().toISOString() };
  await upsertRecord('system_config', { key: KEY, value }, 'key');
}

async function readStored(): Promise<StoredHash | null> {
  try {
    const row = await getRecord<{ value?: StoredHash }>('system_config', KEY, 'key');
    const v = row?.value;
    return v?.salt && v?.hash ? v : null;
  } catch {
    return null;
  }
}

export async function agentTokenStatus(): Promise<{ configured: boolean; source: 'env' | 'admin-page' | 'none'; updatedAt?: string }> {
  if ((process.env.WHATSAPP_AGENT_TOKEN || '').trim()) return { configured: true, source: 'env' };
  const s = await readStored();
  return s ? { configured: true, source: 'admin-page', updatedAt: s.updatedAt } : { configured: false, source: 'none' };
}

/** True when `provided` matches the env token or the hash saved from the admin page. */
export async function verifyAgentToken(provided: string): Promise<boolean> {
  if (!provided) return false;
  const env = (process.env.WHATSAPP_AGENT_TOKEN || '').trim();
  if (env && safeEqualStr(provided, env)) return true;
  const s = await readStored();
  return Boolean(s && safeEqualStr(scryptHex(provided, s.salt), s.hash));
}

const ARM_KEY = 'whatsapp_agent_send_armed';

/**
 * Live-send switch, set from the admin page (no env editing). Arming lasts a
 * limited time and then turns itself off. WHATSAPP_AGENT_SEND_ENABLED=true in
 * env still works as a permanent override.
 */
export async function setSendArmed(minutes: number): Promise<{ armedUntil: string | null }> {
  const armedUntil = minutes > 0 ? new Date(Date.now() + Math.min(minutes, 120) * 60000).toISOString() : null;
  await upsertRecord('system_config', { key: ARM_KEY, value: { armedUntil } }, 'key');
  return { armedUntil };
}

export async function isSendArmed(): Promise<boolean> {
  if (process.env.WHATSAPP_AGENT_SEND_ENABLED === 'true') return true;
  try {
    const row = await getRecord<{ value?: { armedUntil?: string | null } }>('system_config', ARM_KEY, 'key');
    const until = row?.value?.armedUntil;
    return Boolean(until && new Date(until).getTime() > Date.now());
  } catch {
    return false;
  }
}
