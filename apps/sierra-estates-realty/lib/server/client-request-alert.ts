import 'server-only';

/**
 * CLIENT REQUEST ALERT — the message the owner actually wants.
 *
 * When a new request lands (the /request landing form, the property viewing
 * form, or the admin's own add), he should not have to open the admin to know
 * who asked and what fits them. One message carries the request code, the
 * client, the ask, and the top units with their codes and prices.
 *
 * Channels:
 *   · Telegram to his own role chat (`ceo`) — live today.
 *   · WhatsApp — his preferred channel, but the gateway is returning 403, so
 *     it is a switch: it only fires when WHATSAPP_REQUEST_ALERTS_LIVE=true and
 *     a gateway URL is configured. Until then the result says "skipped", it
 *     never pretends to have sent.
 *
 * The result is returned to the caller and surfaced in the API response, so a
 * silent failure is impossible: every call reports per-channel ok/error.
 */

import { logger } from '@/lib/logger';

export interface AlertMatch {
  unitCode: string;
  compound: string;
  price: number | null;
  priceFormatted: string;
  bedrooms: number | null;
  areaSqm: number | null;
  mode: string;
  /** Set when this unit came from a relaxed pass; shown so it never reads exact. */
  relaxation?: string;
  /** The listing states no bedroom count. */
  bedroomsUnconfirmed?: boolean;
}

export interface AlertRequest {
  requestCode: string;
  name: string;
  phone: string;
  mode: string;
  compound: string;
  bedrooms?: number | null;
  budget: string;
  source: string;
  matchedUnitCodes?: string[];
  /** Stages applied, in order. Empty means the matches are exact. */
  relaxations?: string[];
  /** True when the request could not be written anywhere: say so, loudly. */
  persistenceFailed?: boolean;
}

export interface AlertChannelResult {
  channel: 'telegram' | 'whatsapp';
  ok: boolean;
  target?: string;
  status: 'sent' | 'skipped' | 'failed';
  error?: string;
}

export interface AlertResult {
  ok: boolean;
  channels: AlertChannelResult[];
  text: string;
}

const ADMIN_LINK = 'https://sierra-estates.net/admin/client-requests';

const MODE_AR: Record<string, string> = {
  sale: 'بيع',
  resale: 'بيع',
  rent: 'إيجار',
  primary: 'أولية',
  advisory: 'استشارة',
};

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function money(match: AlertMatch): string {
  if (match.priceFormatted) return match.priceFormatted;
  if (typeof match.price === 'number' && match.price > 0) {
    return `${Math.round(match.price).toLocaleString('en-US')} EGP`;
  }
  return 'السعر عند الطلب';
}

/**
 * The exact message text. Pure: same input, same output, so it can be pinned
 * by a test and quoted to the owner before it ever sends.
 */
export function buildClientRequestAlert(
  request: AlertRequest,
  matches: AlertMatch[],
  maxMatches = 3,
): string {
  const top = matches.slice(0, maxMatches);
  const lines: string[] = [];

  if (request.persistenceFailed) {
    // The visitor was told to call instead. This alert exists so the owner
    // knows a lead reached the site and was NOT saved — never that it arrived.
    lines.push('🚨 <b>طلب لم يُحفظ — العميل لم يُخزَّن في قاعدة البيانات</b>');
    lines.push('اتصل بالعميل من الرقم أدناه قبل أن يضيع.');
    lines.push('');
  }
  lines.push(`🔔 <b>طلب جديد ${esc(request.requestCode)}</b>`);
  lines.push(`العميل: ${esc(request.name)}`);
  lines.push(`الموبايل: <code>${esc(request.phone)}</code>`);
  lines.push(`النوع: ${esc(MODE_AR[request.mode] || request.mode)}`);
  lines.push(`الكمبوند: ${esc(request.compound || 'غير محدد')}`);
  lines.push(`غرف النوم: ${esc(request.bedrooms ?? 'غير محدد')}`);
  lines.push(`الميزانية: ${esc(request.budget || 'مفتوحة')}`);
  lines.push(`المصدر: ${esc(request.source)}`);
  lines.push('');

  const relaxations = request.relaxations ?? [];
  if (top.length === 0) {
    lines.push('⚠️ <b>مفيش وحدات مطابقة</b> بالفلتر الحالي (نوع العملية + الكمبوند + الميزانية + صورة نضيفة).');
  } else if (relaxations.length > 0) {
    // Never let a relaxed result read as an exact one.
    lines.push(`⚠️ <b>مش مطابقة بالظبط</b> — وسّعنا بالترتيب: ${esc(relaxations.join(' ثم '))}`);
    lines.push(`<b>أقرب وحدات (${top.length}):</b>`);
  } else {
    lines.push(`<b>الوحدات المطابقة (${top.length}):</b>`);
    top.forEach((match, index) => {
      const bits = [
        `<b>${esc(match.unitCode)}</b>`,
        money(match),
        match.compound ? esc(match.compound) : '',
        typeof match.areaSqm === 'number' && match.areaSqm > 0 ? `${match.areaSqm} م²` : '',
        typeof match.bedrooms === 'number' && match.bedrooms > 0 ? `${match.bedrooms} غرف` : '',
        match.bedroomsUnconfirmed ? 'غرف غير مؤكدة' : '',
        match.relaxation ? `↔ ${esc(match.relaxation)}` : '',
      ].filter(Boolean);
      lines.push(`${index + 1}. ${bits.join(' · ')}`);
    });
  }

  lines.push('');
  lines.push(`<a href="${ADMIN_LINK}">افتح صفحة الريكويستس</a>`);
  return lines.join('\n');
}

function whatsappLaneEnabled(): boolean {
  const live = (process.env.WHATSAPP_REQUEST_ALERTS_LIVE || '').trim().toLowerCase();
  if (live !== 'true' && live !== '1' && live !== 'yes') return false;
  return Boolean(
    (process.env.OPENWA_GATEWAY_URL || process.env.WHATSAPP_GATEWAY_URL || '').trim(),
  );
}

/**
 * Send the alert. Never throws: the caller is an intake route that has already
 * answered the visitor, and a notification failure must not break the request.
 */
export async function sendClientRequestAlert(
  request: AlertRequest,
  matches: AlertMatch[],
): Promise<AlertResult> {
  const text = buildClientRequestAlert(request, matches);
  const channels: AlertChannelResult[] = [];

  // 1. Telegram to his own role chat.
  try {
    const { resolveRoleChat } = await import('@/lib/server/telegram-role-chats');
    const resolved = await resolveRoleChat('ceo');
    const chatId = resolved?.chatId ?? '';
    if (!chatId) {
      channels.push({
        channel: 'telegram',
        ok: false,
        status: 'skipped',
        error:
          'ceo_chat_not_registered: the owner chat id is not set (bot /staffsetup or TELEGRAM_CEO_CHAT_ID)',
      });
    } else {
      const { sendTelegramNotification } = await import('@/lib/services/TelegramNotifier');
      const sent = await sendTelegramNotification(text, { chatId });
      channels.push({
        channel: 'telegram',
        ok: sent.ok,
        target: 'ceo',
        status: sent.ok ? 'sent' : 'failed',
        error: sent.ok ? undefined : sent.error,
      });
    }
  } catch (err) {
    channels.push({
      channel: 'telegram',
      ok: false,
      status: 'failed',
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 2. WhatsApp: his preferred channel, switched off until the gateway is live.
  //    The message goes into the existing whatsapp_queue (the dispatch worker
  //    drains it), so this is one insert and never a blocking send.
  if (!whatsappLaneEnabled()) {
    channels.push({
      channel: 'whatsapp',
      ok: false,
      status: 'skipped',
      error: 'gateway_not_live: set WHATSAPP_REQUEST_ALERTS_LIVE=true once the gateway answers',
    });
  } else {
    try {
      const target = (process.env.OWNER_WHATSAPP_NUMBER || process.env.SIERRA_OWNER_WHATSAPP || '').trim();
      if (!target) {
        channels.push({
          channel: 'whatsapp',
          ok: false,
          status: 'skipped',
          error: 'owner_whatsapp_not_configured: set OWNER_WHATSAPP_NUMBER',
        });
      } else {
        const { enqueueWhatsAppJob } = await import('@/lib/server/whatsapp-queue');
        const jobId = await enqueueWhatsAppJob({
          purpose: 'general-outreach',
          toPhone: target,
          toName: 'Sierra owner',
          body: stripHtml(text),
          metadata: { lane: 'client_request_alert', requestCode: request.requestCode },
        });
        channels.push({
          channel: 'whatsapp',
          ok: Boolean(jobId),
          target,
          status: jobId ? 'sent' : 'failed',
          error: jobId ? undefined : 'queue_insert_failed',
        });
      }
    } catch (err) {
      channels.push({
        channel: 'whatsapp',
        ok: false,
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const ok = channels.some((channel) => channel.ok);
  if (!ok) {
    logger.warn(
      `[client-request-alert] ${request.requestCode} not delivered on any channel: ` +
        channels.map((c) => `${c.channel}=${c.status}${c.error ? `(${c.error})` : ''}`).join(' '),
    );
  }
  return { ok, channels, text };
}

/** Plain-text rendering of the same message, for channels without HTML. */
export function stripHtml(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
