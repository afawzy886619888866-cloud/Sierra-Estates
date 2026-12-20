/**
 * Group-reply privacy guard for Sierra Estates WhatsApp bot.
 *
 * Rule (Ahmed / Sierra Estates policy):
 *   - Public replies inside WhatsApp groups may share ONLY unit details and
 *     the deterministic unit code (e.g. SE-1042, SB-552, PROP-99).
 *   - Owner/broker phone numbers MUST NEVER be posted in a group reply.
 *   - Extracted phone numbers are formatted into a private forward payload
 *     addressed to Ahmed (via AHMED_PRIVATE_WHATSAPP when configured).
 */

export interface GroupPrivacyContext {
  from: string;
  groupName?: string;
  unitCode?: string;
}

export interface GroupPrivacyResult {
  publicReply: string;
  redactedPhones: string[];
  privateForwardText: string | null;
}

const UNIT_CODE_RE = /\b(?:SE|SB|SBE|PROP)[- ]?\d{3,6}\b/i;

/**
 * Matches Egyptian mobile/landline & international phone numbers while
 * avoiding unit codes (SE-1234) and comma-formatted prices (5,000,000).
 */
const PHONE_CANDIDATE_RE =
  /(?<![A-Za-z0-9,])(?:\+?\s*20[\s.-]*1[0125](?:[\s.-]*\d){8}|01[0125](?:[\s.-]*\d){8}|\+\d{1,3}[\s.-]*(?:\d[\s.-]*){8,12}\d)(?![\dA-Za-z,])/g;

export function isGroupMessage(msg: { from?: string; groupName?: string }): boolean {
  const from = String(msg.from || '').trim();
  if (from.endsWith('@g.us') || from.startsWith('120363')) return true;
  const groupName = String(msg.groupName || '').trim();
  if (groupName && groupName.toLowerCase() !== 'direct message') return true;
  return false;
}

export function extractPhoneNumbers(text: string): string[] {
  const src = String(text || '');
  const found: string[] = [];
  const seen = new Set<string>();
  const matches = src.match(PHONE_CANDIDATE_RE) || [];
  for (const raw of matches) {
    const trimmed = raw.trim();
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) continue;
    // Skip duplicate normalized phone forms.
    if (seen.has(digits)) continue;
    seen.add(digits);
    found.push(trimmed);
  }
  return found;
}

export function enforceGroupReplyPrivacy(
  replyText: string,
  ctx: GroupPrivacyContext,
): GroupPrivacyResult {
  const original = String(replyText || '');
  if (!isGroupMessage(ctx)) {
    return { publicReply: original, redactedPhones: [], privateForwardText: null };
  }

  const redactedPhones = extractPhoneNumbers(original);
  if (redactedPhones.length === 0) {
    return { publicReply: original, redactedPhones: [], privateForwardText: null };
  }

  const replacement = 'تواصل معنا على الخاص للتفاصيل';
  const publicReply = original
    .replace(PHONE_CANDIDATE_RE, replacement)
    .replace(new RegExp(`(?:${replacement}[\\s,،/|-]*){2,}`, 'g'), replacement)
    .replace(/\s{2,}/g, ' ')
    .trim();

  const detectedCode = ctx.unitCode || original.match(UNIT_CODE_RE)?.[0] || null;
  const lines = [
    '🔒 [Group Privacy Forward — Sierra Estates]',
    `المجموعة: ${ctx.groupName || ctx.from}`,
    ...(detectedCode ? [`كود الوحدة: ${detectedCode}`] : []),
    `الأرقام المستخرجة (محجوبة من الرد العام): ${redactedPhones.join(' , ')}`,
  ];

  return {
    publicReply,
    redactedPhones,
    privateForwardText: lines.join('\n'),
  };
}

/**
 * Best-effort private WhatsApp forward to Ahmed. No-ops cleanly in test mode
 * or when AHMED_PRIVATE_WHATSAPP / gateway auth is absent.
 */
export async function forwardPrivateLeadToAhmed(text: string): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
    return { ok: false, skipped: true };
  }
  const target = String(process.env.AHMED_PRIVATE_WHATSAPP || '').trim();
  const baseUrl = String(process.env.WHATSAPP_API_URL || '').replace(/\/+$/, '');
  const apiKey = String(process.env.WHATSAPP_API_TOKEN || process.env.OPENWA_ADMIN_API_KEY || '').trim();
  if (!target || !baseUrl || !apiKey) {
    return { ok: false, skipped: true };
  }
  const digits = target.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return { ok: false, error: 'invalid_ahmed_private_whatsapp' };
  }
  try {
    const res = await fetch(`${baseUrl}/api/messages/send-text`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      body: JSON.stringify({
        chatId: `${digits}@c.us`,
        text,
        allowGroup: false,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
