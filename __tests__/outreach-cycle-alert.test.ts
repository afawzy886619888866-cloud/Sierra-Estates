import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildFailureRecord,
  failureSentence,
  reportCycleFailure,
} from '../infra/cloudflare/whatsapp-workflow/src/cycle-alert';

/**
 * A FAILED OUTREACH CYCLE MUST BE LOUD (2026-12-31).
 *
 * The scheduled handler used to discard the cycle's result, so when the master
 * sheet stopped being readable every cron run failed with nothing said and owner
 * outreach stopped. These pin the reporting path: the journal row a human finds
 * later, the Telegram message when it is configured, and the structured log line
 * that marks the invocation failed when neither channel works.
 */

const FAILED = { status: 'error', error: 'sheet auth: GOOGLE_SERVICE_ACCOUNT_JSON is not set on this Worker.' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('outreach cycle failure reporting', () => {
  it('says what failed, in the words the cycle returned', () => {
    expect(failureSentence(FAILED)).toContain('Owner outreach cycle failed');
    expect(failureSentence(FAILED)).toContain('GOOGLE_SERVICE_ACCOUNT_JSON');
    expect(failureSentence({ status: 'error' })).toContain('no detail was returned');
  });

  it('builds a journal row with the columns the admin activity table uses', () => {
    const record = buildFailureRecord(FAILED, new Date('2026-12-31T06:30:00Z'));
    expect(record.type).toBe('outreach_cycle_failed');
    expect(record.actor_id).toBe('system');
    expect(record.created_at).toBe('2026-12-31T06:30:00.000Z');
    expect(record.description).toBe(record.text);
    // snake_case, because the row is inserted over REST, not through the SDK
    expect(Object.keys(record).sort()).toEqual(
      ['actor_id', 'actor_name', 'color', 'created_at', 'description', 'text', 'type'],
    );
  });

  it('records the failure in the admin journal and logs it', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchFn = vi.fn(async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      return { ok: true, status: 201 } as any;
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await reportCycleFailure(
      { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'service-key' },
      FAILED,
      fetchFn as any,
    );

    expect(result.recorded).toBe(true);
    expect(result.telegram).toBe('not_configured');
    expect(calls[0].url).toBe('https://db.example/rest/v1/activities');
    const body = JSON.parse(calls[0].init.body);
    expect(body.type).toBe('outreach_cycle_failed');
    expect(body.description).toContain('GOOGLE_SERVICE_ACCOUNT_JSON');
    // the structured line that marks the cron run failed in Cloudflare's metrics
    expect(String(log.mock.calls[0][0])).toContain('outreach_cycle_failed');
  });

  it('alerts on Telegram when the two optional secrets are set', async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (url: any) => {
      urls.push(String(url));
      return { ok: true, status: 200 } as any;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await reportCycleFailure(
      {
        SUPABASE_URL: 'https://db.example',
        SUPABASE_SERVICE_ROLE_KEY: 'service-key',
        TELEGRAM_BOT_TOKEN: 'bot-token',
        TELEGRAM_ADMIN_CHAT_ID: '12345',
      },
      FAILED,
      fetchFn as any,
    );

    expect(result.telegram).toBe('sent');
    expect(urls.some((u) => u.includes('/botbot-token/sendMessage'))).toBe(true);
  });

  it('still logs when no channel is configured, and never throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await reportCycleFailure({}, FAILED, vi.fn() as any);
    expect(result.recorded).toBe(false);
    expect(result.recordError).toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(log).toHaveBeenCalled();
  });

  it('survives a fetch that throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchFn = vi.fn(async () => {
      throw new Error('network down');
    });
    const result = await reportCycleFailure(
      { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'k', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_ADMIN_CHAT_ID: '1' },
      FAILED,
      fetchFn as any,
    );
    expect(result.recorded).toBe(false);
    expect(result.telegram).toBe('failed');
    expect(result.recordError).toContain('network down');
  });
});
