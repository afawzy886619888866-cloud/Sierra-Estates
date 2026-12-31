/**
 * Escapes text for Telegram's HTML parse mode.
 *
 * Every sendMessage here uses parse_mode: 'HTML', so any untrusted value
 * interpolated into a message body (a lead's name, a free-text enquiry) can
 * otherwise inject markup — or break the send outright, since Telegram rejects
 * malformed HTML. Telegram only needs these three escaped.
 *
 * Escape the VALUES, never the template: escaping the whole message would strip
 * the <b>/<i> tags the templates rely on.
 */
export function escapeTelegramHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * A send that failed says so (2026-12-26).
 *
 * This function used to swallow every failure: a missing token warned and
 * returned, a non-2xx logged and returned, an exception was caught and
 * returned. Its caller in app/(en)/api/leads/route.ts awaited it and then answered
 * {success:true}, so a lead could be captured, the owner never told, and
 * nothing anywhere recorded the miss. It now returns what happened, and the
 * caller is responsible for putting a failure somewhere a person reads.
 */
export interface TelegramSendResult {
  ok: boolean;
  /** Present when ok is false: why nothing was delivered. */
  error?: string;
}

export async function sendTelegramMessage(message: string): Promise<TelegramSendResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    const error = 'telegram_not_configured (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID missing)';
    console.error(`[telegram] ${error} — message not sent`);
    return { ok: false, error };
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: 'HTML'
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      const error = `HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`;
      console.error(`[telegram] send failed ${error}`);
      return { ok: false, error };
    }
    return { ok: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`[telegram] send threw: ${reason}`);
    return { ok: false, error: reason };
  }
}
