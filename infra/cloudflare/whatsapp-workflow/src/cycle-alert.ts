/**
 * A FAILED OUTREACH CYCLE MUST BE LOUD (2026-12-31).
 *
 * The scheduled handler used to do `ctx.waitUntil(runOutreachCycle(...))` and
 * throw the result away. When the master sheet stopped being publicly readable
 * the cycle returned `{status:'error'}` on every run, nobody was told, and owner
 * outreach simply stopped. The missing alert path was half the bug.
 *
 * So a non-ok cycle now leaves two traces a human actually sees:
 *   · a row in the admin activity journal (`activities`), which needs no new
 *     secret - the Worker already holds the Supabase service-role key;
 *   · a Telegram message when TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID are
 *     set on the Worker, which is optional and never required to deploy.
 * And it always logs one structured `console.error`, so the cron invocation is
 * marked failed in Cloudflare's own metrics even when both channels are down.
 *
 * Nothing here reports owner data: a failure message carries the cycle's own
 * error string and the tab it read, never a row, a phone or a name.
 */

export interface CycleSummary {
  status: 'ok' | 'skipped' | 'error' | string;
  error?: string;
  reason?: string;
  [key: string]: unknown;
}

export interface AlertEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
}

export interface FailureRecord {
  type: string;
  actor_id: string;
  actor_name: string;
  description: string;
  text: string;
  color: string;
  created_at: string;
}

/** The sentence a person reads, in the journal and in Telegram. */
export function failureSentence(summary: CycleSummary): string {
  const detail = String(summary.error || summary.reason || 'no detail was returned').trim();
  return `Owner outreach cycle failed: ${detail}`;
}

export function buildFailureRecord(summary: CycleSummary, now = new Date()): FailureRecord {
  const description = failureSentence(summary);
  return {
    type: 'outreach_cycle_failed',
    actor_id: 'system',
    actor_name: 'Owner outreach',
    description,
    text: description,
    color: 'var(--red-light, #b3261e)',
    created_at: now.toISOString(),
  };
}

export interface AlertResult {
  /** The journal row was written, so a human can find the failure later. */
  recorded: boolean;
  /** What happened on Telegram: sent, not_configured, or failed. */
  telegram: 'sent' | 'not_configured' | 'failed';
  /** Why the journal row could not be written, when it could not. */
  recordError?: string;
}

/**
 * Record a failed cycle where a human will see it. Never throws: a reporting
 * path that can throw turns a reported failure back into a silent one.
 */
export async function reportCycleFailure(
  env: AlertEnv,
  summary: CycleSummary,
  fetchFn: typeof fetch = fetch,
  now = new Date(),
): Promise<AlertResult> {
  const record = buildFailureRecord(summary, now);
  const sentence = record.description;

  // Always: one structured line in the Worker log, so the cron run is marked
  // failed in Cloudflare's metrics even if every channel below is down.
  console.error(JSON.stringify({ event: 'outreach_cycle_failed', detail: sentence, at: record.created_at }));

  let recorded = false;
  let recordError: string | undefined;
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const res = await fetchFn(`${env.SUPABASE_URL}/rest/v1/activities`, {
        method: 'POST',
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(record),
      });
      recorded = res.ok;
      if (!res.ok) recordError = `activities insert answered HTTP ${res.status}`;
    } catch (err: any) {
      recordError = err?.message || 'activities insert threw';
    }
  } else {
    recordError = 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set on this Worker';
  }

  let telegram: AlertResult['telegram'] = 'not_configured';
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_ADMIN_CHAT_ID) {
    try {
      const res = await fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_ADMIN_CHAT_ID,
          text: `🚨 Sierra Estates\n${sentence}`,
          disable_web_page_preview: true,
        }),
      });
      telegram = res.ok ? 'sent' : 'failed';
    } catch {
      telegram = 'failed';
    }
  }

  if (!recorded && recordError) {
    console.error(JSON.stringify({ event: 'outreach_failure_not_recorded', detail: recordError }));
  }

  return { recorded, telegram, recordError };
}
