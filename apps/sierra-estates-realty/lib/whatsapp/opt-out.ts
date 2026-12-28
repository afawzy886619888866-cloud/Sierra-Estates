import 'server-only';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

const TASHKEEL_RE = /[\u064B-\u0652\u0670\u0640]/g;
const ARABIC_INDIC_RE = /[٠-٩]/g;
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export const OPT_OUT_PATTERNS: readonly string[] = [
  'الغاء',
  'الالغاء',
  'الغاء الرسائل',
  'توقف',
  'ازعاج',
  'عدم ارسال',
  'stop',
  'unsubscribe',
  'opt out',
  // Added 28 Dec 2026. These are the words a person actually uses to end a
  // conversation; without them "بلاش تكلمني تاني" got a sales reply.
  'بلاش',
  'مش عايز',
  'كفايه',
  'ما تبعتليش',
  'الغي',
];

export function normalizeArabicText(text: string): string {
  return String(text || '')
    .replace(TASHKEEL_RE, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePhoneCanonical(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const withAscii = String(raw).replace(ARABIC_INDIC_RE, (d) =>
    String(ARABIC_INDIC_DIGITS.indexOf(d)),
  );
  let digits = withAscii.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 12) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return digits;
}

export function isOptOutText(rawText: string): boolean {
  const normalized = normalizeArabicText(rawText);
  if (!normalized) return false;
  return OPT_OUT_PATTERNS.some((p) =>
    p.includes(' ')
      ? normalized.includes(p)
      : new RegExp(`(?:^|\\s)${p}(?:\\s|$|[.!؟,])`).test(normalized),
  );
}

function safeSupabase() {
  try {
    const isMock = Boolean(
      (getSupabaseAdmin as unknown as { _isMockFunction?: boolean })?._isMockFunction,
    );
    if (!isMock) {
      const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
      const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
      if (
        !url ||
        !key ||
        /^(test-service-role-key|test-anon-key|undefined|null)$/i.test(key) ||
        /example\.supabase\.co/i.test(url)
      ) {
        return null;
      }
    }
    if (typeof isSupabaseAdminConfigured === 'function' && !isSupabaseAdminConfigured()) {
      return null;
    }
    const sb = getSupabaseAdmin();
    if (!sb || typeof sb.from !== 'function') return null;
    return sb;
  } catch {
    return null;
  }
}

export async function isOptedOut(phone: string): Promise<boolean> {
  const canonical = normalizePhoneCanonical(phone);
  if (!canonical) return false;
  const sb = safeSupabase();
  if (!sb) return false;

  try {
    const { data, error } = await sb
      .from('opt_out')
      .select('phone_normalized')
      .eq('phone_normalized', canonical)
      .limit(20);
    if (error || !Array.isArray(data)) return false;
    return (data as Array<Record<string, unknown>>).some(
      (r) => String(r.phone_normalized ?? '') === canonical,
    );
  } catch {
    return false;
  }
}

export async function recordOptOut(input: {
  phone: string;
  rawPhone?: string | null;
  triggerMessage?: string | null;
  sourceLine?: string | null;
}): Promise<{ ok: boolean; phoneNormalized: string | null; error?: string }> {
  const canonical = normalizePhoneCanonical(input.phone);
  if (!canonical) {
    return { ok: false, phoneNormalized: null, error: 'Invalid phone number' };
  }
  const sb = safeSupabase();
  if (!sb) {
    return { ok: false, phoneNormalized: canonical, error: 'Supabase not configured' };
  }

  try {
    const { error } = await sb.from('opt_out').upsert(
      {
        phone_normalized: canonical,
        raw_phone: input.rawPhone ?? input.phone,
        trigger_message: input.triggerMessage ? String(input.triggerMessage).slice(0, 500) : null,
        source_line: input.sourceLine ? String(input.sourceLine).slice(0, 80) : null,
      },
      { onConflict: 'phone_normalized' },
    );
    if (error) {
      return { ok: false, phoneNormalized: canonical, error: error.message };
    }
    return { ok: true, phoneNormalized: canonical };
  } catch (err) {
    return {
      ok: false,
      phoneNormalized: canonical,
      error: err instanceof Error ? err.message : 'opt_out_upsert_failed',
    };
  }
}

export async function gateOutbound(phone: string): Promise<{
  allowed: boolean;
  reason?:
    | 'blocked_opt_out'
    | 'blocked_suppressed'
    | 'opt_out_check_unavailable'
    | 'invalid_phone';
  phoneNormalized: string | null;
}> {
  const phoneNormalized = normalizePhoneCanonical(phone);
  if (!phoneNormalized) {
    return { allowed: false, reason: 'invalid_phone', phoneNormalized: null };
  }

  const sb = safeSupabase();
  if (!sb) {
    return { allowed: false, reason: 'opt_out_check_unavailable', phoneNormalized };
  }

  try {
    const { data, error } = await sb
      .from('opt_out')
      .select('phone_normalized')
      .eq('phone_normalized', phoneNormalized)
      .limit(20);
    if (error || !Array.isArray(data)) {
      return { allowed: false, reason: 'opt_out_check_unavailable', phoneNormalized };
    }
    const blocked = (data as Array<Record<string, unknown>>).some(
      (row) => String(row.phone_normalized ?? '') === phoneNormalized,
    );
    if (!blocked) {
      // The suppression registry (public.suppressed_numbers, 2026-12-22): a dead
      // line or a wrong number, which is not the same thing as a person saying no
      // but must block the send just the same. Unreadable is not empty.
      const { data: suppressed, error: suppressedError } = await sb
        .from('suppressed_numbers')
        .select('digits')
        .eq('digits', phoneNormalized)
        .limit(1);
      if (suppressedError) {
        return { allowed: false, reason: 'opt_out_check_unavailable', phoneNormalized };
      }
      if (Array.isArray(suppressed) && suppressed.length > 0) {
        logger.warn(`[opt-out] blocked_suppressed for ${phoneNormalized}`);
        return { allowed: false, reason: 'blocked_suppressed', phoneNormalized };
      }
      return { allowed: true, phoneNormalized };
    }

    logger.warn(`[opt-out] skipped_opt_out for ${phoneNormalized}`);
    return { allowed: false, reason: 'blocked_opt_out', phoneNormalized };
  } catch {
    return { allowed: false, reason: 'opt_out_check_unavailable', phoneNormalized };
  }
}

export async function cancelPendingFollowUps(phone: string): Promise<{ cancelled: number }> {
  const canonical = normalizePhoneCanonical(phone);
  const sb = safeSupabase();
  if (!canonical || !sb) return { cancelled: 0 };

  try {
    const { data, error } = await sb
      .from('whatsapp_queue')
      .update({
        status: 'cancelled',
        error_message: 'cancelled_opt_out',
        updated_at: new Date().toISOString(),
      })
      .ilike('recipient_phone', `*${canonical}*`)
      .in('status', ['queued', 'pending'])
      .select('id');
    if (error || !Array.isArray(data)) return { cancelled: 0 };
    return { cancelled: data.length };
  } catch {
    return { cancelled: 0 };
  }
}

export async function unblockOptOut(idOrPhone: string): Promise<{ ok: boolean; error?: string }> {
  const sb = safeSupabase();
  if (!sb) return { ok: false, error: 'Supabase not configured' };

  const trimmed = String(idOrPhone || '').trim();
  if (!trimmed) return { ok: false, error: 'Missing id or phone' };

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
  try {
    if (isUuid) {
      const { error } = await sb.from('opt_out').delete().eq('id', trimmed);
      return error ? { ok: false, error: error.message } : { ok: true };
    }
    const canonical = normalizePhoneCanonical(trimmed);
    if (!canonical) return { ok: false, error: 'Invalid phone number' };
    const { error } = await sb.from('opt_out').delete().eq('phone_normalized', canonical);
    return error ? { ok: false, error: error.message } : { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'opt_out_delete_failed',
    };
  }
}
