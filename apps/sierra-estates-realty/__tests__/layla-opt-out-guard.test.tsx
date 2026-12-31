/**
 * Layla bot scripts registry + STRICT opt-out guard — test confirmation.
 * ─────────────────────────────────────────────────────────────────────────────
 * Proves the task's acceptance flow end-to-end:
 *   1. Sending "إلغاء" / "الغاء" (or الالغاء / الغاء الرسائل / stop /
 *      unsubscribe, with tashkeel or JID suffixes) is DETECTED and the
 *      normalized number is UPSERTED into public.opt_out.
 *   2. Every subsequent outbound send is HARD-BLOCKED (gateOutbound /
 *      getMergedOptOutDigits) and logged as skipped_opt_out.
 *   3. Pending follow-ups (48h prompts, photo harvest) are CANCELLED.
 *   4. The 13 official scripts seed (JSON + TS constant) satisfies the strict
 *      content rules: no emojis, no {placeholders} in opening_message, exact
 *      opt-out word إلغاء preserved.
 */
jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: jest.fn(),
  unauthorizedResponse: jest.fn(() => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })),
}));

jest.mock('@sierra-estates/db', () => ({
  getSupabaseAdmin: jest.fn(),
  isSupabaseAdminConfigured: jest.fn(() => true),
}));

jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));

import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { getSupabaseAdmin } from '@sierra-estates/db';
import {
  normalizePhoneCanonical,
  isOptOutText,
  isOptedOut,
  recordOptOut,
  gateOutbound,
  cancelPendingFollowUps,
  unblockOptOut,
} from '@/lib/whatsapp/opt-out';
import { LAYLA_SCRIPTS_SEED, loadActiveLaylaScripts } from '@/lib/whatsapp/layla-scripts';
import { GET as botScriptsGet, PUT as botScriptsPut, POST as botScriptsPost } from '../app/(en)/api/admin/bot-scripts/route';
import { POST as optOutPost, DELETE as optOutDelete } from '../app/(en)/api/admin/opt-out/route';

// ── Runner-side guard (CommonJS, same normalization contract) ────────────────
const runnerGuard = require('../../../workflows/lib/opt-out-guard.js');
const inbox = require('../../../workflows/lib/inbox.js');

const verifyAdminRequestMock = verifyAdminRequest as jest.MockedFunction<typeof verifyAdminRequest>;
const getSupabaseAdminMock = getSupabaseAdmin as jest.Mock;

const adminAuth = { authenticated: true, access: 'admin' as const, role: 'superadmin', scope: null };

const req = (url: string, init?: RequestInit) => new NextRequest(`http://localhost:3000${url}`, init);

/** Flexible Supabase builder mock: table → fluent chain → recorded calls. */
function supabaseMock() {
  const calls: Array<{ table: string; op: string; payload?: unknown }> = [];
  let optOutRows: Array<Record<string, unknown>> = [];
  const builder = (table: string) => {
    const finish = (op: string, payload?: unknown) => {
      calls.push({ table, op, payload });
      if (table === 'opt_out' && op === 'upsert') {
        const row = payload as Record<string, unknown>;
        const idx = optOutRows.findIndex((r) => r.phone_normalized === row.phone_normalized);
        if (idx >= 0) optOutRows[idx] = { ...optOutRows[idx], ...row };
        else optOutRows.push({ ...row });
        return Promise.resolve({ data: [row], error: null });
      }
      if (table === 'opt_out' && op === 'delete') {
        const n = optOutRows.length;
        optOutRows = [];
        return Promise.resolve({ data: Array(n).fill({}), error: null });
      }
      if (table === 'whatsapp_queue' && (op === 'update' || op === 'upsert')) {
        return Promise.resolve({ data: [{ id: 'job-1' }, { id: 'job-2' }], error: null });
      }
      if (table === 'bot_scripts' && op === 'select') return Promise.resolve({ data: [], error: null });
      if (table === 'bot_scripts' && op === 'insert') return Promise.resolve({ data: [payload], error: null });
      return Promise.resolve({ data: [], error: null });
    };
    // select() / update() chains resolve lazily — every chain method returns an
    // awaitable thenable that also keeps chaining.
    const makeChain = (): Record<string, unknown> & PromiseLike<unknown> => {
      const pending: Array<() => Promise<unknown>> = [];
      const obj: Record<string, unknown> = {
        select: (..._args: unknown[]) => obj,
        eq: (..._args: unknown[]) => obj,
        ilike: (..._args: unknown[]) => obj,
        in: (..._args: unknown[]) => obj,
        or: (..._args: unknown[]) => obj,
        order: (..._args: unknown[]) => obj,
        limit: (..._args: unknown[]) => obj,
        update: (payload: unknown) => { pending.push(() => finish('update', payload)); return obj; },
        upsert: (payload: unknown) => { pending.push(() => finish('upsert', payload)); return obj; },
        insert: (payload: unknown) => { void finish('insert', payload); return obj; },
        delete: () => { pending.push(() => finish('delete')); return obj; },
        then: (resolve: (v: unknown) => void) => {
          void Promise.all(pending.map((p) => p())).then((results) => {
            if (results.length > 0 && pending.length > 0) {
              resolve(results[results.length - 1]);
              return;
            }
            const rows = table === 'opt_out' ? optOutRows : [];
            resolve({ data: rows, error: null });
          });
        },
      };
      return obj as Record<string, unknown> & PromiseLike<unknown>;
    };
    return makeChain();
  };
  return {
    calls,
    client: { from: builder },
    get optOutRows() { return optOutRows; },
    set optOutRows(rows: Array<Record<string, unknown>>) { optOutRows = rows; },
  };
}

const realFetch = global.fetch;

beforeEach(() => {
  jest.clearAllMocks();
  verifyAdminRequestMock.mockResolvedValue(adminAuth as never);
});

afterAll(() => {
  global.fetch = realFetch;
});

describe('1. Detection — "إلغاء" and every variant is recognized', () => {
  const cases: Array<[string, boolean]> = [
    ['إلغاء', true],
    ['الغاء', true],
    ['الالغاء', true],
    ['الغاء الرسائل', true],
    ['الغـاء', true],                      // tashkeel/tatweel variants
    ['إلغاء الرسائل.', true],
    ['ابعت كلمة الغاء', true],
    ['STOP', true],
    ['unsubscribe', true],
    ['Stop please', true],
    ['توقف', true],
    ['السعر الغالي جدا', false],           // word-boundary: الغالي ≠ الغاء
    ['عايز اعرف نسبة العمولة', false],
    ['الوحدة متاحة', false],
    ['', false],
  ];
    for (const [text, expected] of cases) {
      it(`detect("${text}") === ${expected} (app + runner identical)`, () => {
        expect(isOptOutText(text)).toBe(expected);
        expect(runnerGuard.isOptOutText(text)).toBe(expected);
        const classified = inbox.classifyOwnerReply(text);
        expect(classified === 'opt_out').toBe(text ? expected : false);
      });
    }
});

describe('2. Normalization — canonical registry identity', () => {
  it.each([
    ['+201012345678', '201012345678'],
    ['01012345678', '201012345678'],
    ['01012345678@c.us', '201012345678'],
    ['01012345678@s.whatsapp.net', '201012345678'],
    ['201012345678', '201012345678'],
    ['+20 101-234-5678', '201012345678'],
    ['٠١٠١٢٣٤٥٦٧٨', '201012345678'],        // Arabic-Indic digits
    ['00 20 1012345678', '201012345678'],
  ])('normalize(%j) → %j', (raw, expected) => {
    expect(normalizePhoneCanonical(raw)).toBe(expected);
    expect(runnerGuard.normalizePhoneCanonical(raw)).toBe(expected);
  });
});

describe('3. إلغاء → opt_out row → subsequent outreach BLOCKED (acceptance flow)', () => {
  const db = supabaseMock();
  beforeAll(() => {
    getSupabaseAdminMock.mockImplementation(() => db.client);
  });

  it('recordOptOut upserts the normalized number with trigger + source line', async () => {
    const result = await recordOptOut({
      phone: '01012345678@c.us',
      rawPhone: '01012345678@c.us',
      triggerMessage: 'الغاء',
      sourceLine: 'line-2',
    });
    expect(result.ok).toBe(true);
    expect(result.phoneNormalized).toBe('201012345678');
    const upsert = db.calls.find((c) => c.table === 'opt_out' && c.op === 'upsert');
    expect(upsert).toBeDefined();
    expect((upsert!.payload as Record<string, unknown>).phone_normalized).toBe('201012345678');
    expect((upsert!.payload as Record<string, unknown>).trigger_message).toBe('الغاء');
    expect((upsert!.payload as Record<string, unknown>).source_line).toBe('line-2');
  });

  it('gateOutbound hard-blocks the recorded number on any subsequent send', async () => {
    const blocked = await gateOutbound('+20 101-234-5678'); // different surface form, same number
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('blocked_opt_out');
    expect(blocked.phoneNormalized).toBe('201012345678');
    const allowed = await gateOutbound('2010999999999');
    expect(allowed.allowed).toBe(true);
    expect(await isOptedOut('01012345678')).toBe(true);
  });

  it('fails closed when the canonical opt-out lookup is unavailable', async () => {
    getSupabaseAdminMock.mockReturnValueOnce({
      from: () => ({
        select: () => ({
          eq: () => ({
            limit: async () => ({ data: null, error: { message: 'database unavailable' } }),
          }),
        }),
      }),
    } as never);

    await expect(gateOutbound('01012345678')).resolves.toMatchObject({
      allowed: false,
      reason: 'opt_out_check_unavailable',
      phoneNormalized: '201012345678',
    });
  });

  it('cancelPendingFollowUps cancels queued/pending jobs for the number', async () => {
    const res = await cancelPendingFollowUps('01012345678');
    expect(res.cancelled).toBe(2); // fixture returns 2 job rows
    const update = db.calls.find((c) => c.table === 'whatsapp_queue' && c.op === 'update');
    expect(update).toBeDefined();
    expect((update!.payload as Record<string, unknown>).status).toBe('cancelled');
    expect((update!.payload as Record<string, unknown>).error_message).toBe('cancelled_opt_out');
  });

  it('runner-side gate blocks the same number via the merged set', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.includes('/rest/v1/opt_out')) {
        return new Response(JSON.stringify([{ phone_normalized: '201012345678' }]), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    }) as unknown as typeof fetch;
    const merged = await runnerGuard.getMergedOptOutDigits('/nonexistent-state-dir');
    expect(runnerGuard.isOptedOutDigits('01012345678@c.us', merged)).toBe(true);
  });

  it('manual unblock removes the row and re-allows sends', async () => {
    const res = await unblockOptOut('01012345678');
    expect(res.ok).toBe(true);
    expect(db.calls.some((c) => c.table === 'opt_out' && c.op === 'delete')).toBe(true);
    db.optOutRows = [];
    const gate = await gateOutbound('01012345678');
    expect(gate.allowed).toBe(true);
  });
});

describe('4. Official seed — strict content rules', () => {
  const repoRoot = path.resolve(__dirname, '..', '..', '..');
  const seedJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'config', 'layla-scripts.seed.json'), 'utf8'));
  const EXPECTED_KEYS = [
    'opening_message', 'available_no_details', 'details_received', 'not_available',
    'broker_intro', 'who_are_you', 'opt_out', 'followup_48h', 'commission_rate',
    'upfront_fees', 'commission_negotiation', 'broker_terms', 'request_call',
  ];
  const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]/u;

  it('has exactly the 13 official keys with valid categories', () => {
    expect(seedJson.scripts.map((s: { key: string }) => s.key)).toEqual(EXPECTED_KEYS);
    for (const s of seedJson.scripts) {
      expect(['outreach', 'intent_reply', 'followup', 'commission_and_terms']).toContain(s.category);
    }
  });

  it('contains NO emojis anywhere', () => {
    for (const s of seedJson.scripts) {
      expect(EMOJI_RE.test(s.body_ar)).toBe(false);
      expect(EMOJI_RE.test(s.title_ar)).toBe(false);
    }
  });

  it('opening_message has NO placeholders and keeps the exact opt-out word إلغاء', () => {
    const opening = seedJson.scripts.find((s: { key: string }) => s.key === 'opening_message');
    expect(/\{[^}]+\}/.test(opening.body_ar)).toBe(false);
    expect(opening.body_ar).toContain('كلمة إلغاء');
  });

  it('the TS seed constant is byte-identical to the JSON file (no drift)', () => {
    expect(LAYLA_SCRIPTS_SEED).toEqual(seedJson.scripts);
  });

  it('seed script validates the file (--check)', () => {
    const { execSync } = require('child_process') as typeof import('child_process');
    const out = execSync('node scripts/seed-layla-scripts.mjs --check', { cwd: path.join(repoRoot, 'apps', 'sierra-estates-realty'), encoding: 'utf8' });
    expect(out).toContain('Seed OK: 13 scripts');
  });
});

describe('5. Admin API contracts', () => {
  const db = supabaseMock();
  beforeAll(() => {
    getSupabaseAdminMock.mockImplementation(() => db.client);
  });

  it('bot-scripts GET returns grouped official scripts for admin', async () => {
    const res = await botScriptsGet(req('/api/admin/bot-scripts'));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(Array.isArray(json.grouped)).toBe(true);
  });

  it('bot-scripts PUT rejects emoji bodies (422) — strict no-emoji rule', async () => {
    const res = await botScriptsPut(req('/api/admin/bot-scripts', {
      method: 'PUT',
      body: JSON.stringify({ key: 'commission_rate', body_ar: 'العمولة كذا 🌸' }),
    }));
    expect(res.status).toBe(422);
  });

  it('bot-scripts PUT rejects {placeholders} in the opening message (422)', async () => {
    const res = await botScriptsPut(req('/api/admin/bot-scripts', {
      method: 'PUT',
      body: JSON.stringify({ key: 'opening_message', body_ar: 'مساء الخير يا {name}' }),
    }));
    expect(res.status).toBe(422);
  });

  it('bot-scripts PUT saves a clean Arabic body (upsert by key)', async () => {
    const res = await botScriptsPut(req('/api/admin/bot-scripts', {
      method: 'PUT',
      body: JSON.stringify({ key: 'commission_rate', body_ar: 'العمولة النسبة المتعارف عليها فقط عند التعاقد.' }),
    }));
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(db.calls.some((c) => c.table === 'bot_scripts' && c.op === 'upsert')).toBe(true);
  });

  it('bot-scripts POST reset restores the official default body', async () => {
    const res = await botScriptsPost(req('/api/admin/bot-scripts', {
      method: 'POST',
      body: JSON.stringify({ action: 'reset', key: 'opening_message' }),
    }));
    const json = await res.json();
    expect(json.success).toBe(true);
    const upsert = db.calls.filter((c) => c.table === 'bot_scripts' && c.op === 'upsert').pop();
    expect((upsert!.payload as Record<string, unknown>).body_ar).toContain('كلمة إلغاء');
  });

  it('opt-out POST manual block: canonical upsert + pending follow-ups cancelled', async () => {
    const res = await optOutPost(req('/api/admin/opt-out', {
      method: 'POST',
      body: JSON.stringify({ phone: '01098765432', trigger_message: 'manual' }),
    }));
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.phoneNormalized).toBe('201098765432');
    expect(typeof json.cancelledFollowUps).toBe('number');
  });

  it('opt-out DELETE unblocks by phone', async () => {
    const res = await optOutDelete(req('/api/admin/opt-out?phone=01098765432', { method: 'DELETE' }));
    const json = await res.json();
    expect(json.success).toBe(true);
  });

  it('both routes reject unauthenticated mutations', async () => {
    verifyAdminRequestMock.mockResolvedValue({ authenticated: false } as never);
    const putRes = await botScriptsPut(req('/api/admin/bot-scripts', { method: 'PUT', body: JSON.stringify({ key: 'opt_out' }) }));
    expect(putRes.status).toBe(401);
    const postRes = await optOutPost(req('/api/admin/opt-out', { method: 'POST', body: JSON.stringify({ phone: '01000000000' }) }));
    expect(postRes.status).toBe(401);
  });
});

describe('6. Router wiring — every outbound path reads scripts + enforces the gate', () => {
  const read = (p: string): string => fs.readFileSync(path.join(__dirname, '..', '..', '..', p), 'utf-8');

  it('inbox.js: bot_scripts replies + opt_out upsert + follow-up cancel + DM gate', () => {
    const src = read('workflows/lib/inbox.js');
    expect(src).toContain("botScriptFor('opt_out')");
    expect(src).toContain("botScriptFor('available_no_details')");
    expect(src).toContain('recordOptOutSupabase');
    expect(src).toContain('cancelPendingFollowUps');
    expect(src).toContain('getMergedOptOutDigits');
    expect(src).toContain('skipped_opt_out');
    expect(src).toContain("require('./opt-out-guard')");
  });

  it('dispatch.js + outreach.js use the merged Supabase-aware gate set', () => {
    expect(read('workflows/10-whatsapp-dispatch/dispatch.js')).toContain('getMergedOptOutDigits');
    expect(read('workflows/09-owner-outreach/outreach.js')).toContain('getMergedOptOutDigits');
    expect(read('workflows/10-whatsapp-dispatch/dispatch.js')).toContain('skippedOptOut');
    expect(read('workflows/09-owner-outreach/outreach.js')).toContain('skippedOptOut');
  });

  it('all app outbound paths call gateOutbound (send, schedule, direct-send, outbox, webhook)', () => {
    for (const p of [
      'apps/sierra-estates-realty/app/(en)/api/admin/whatsapp/send/route.ts',
      'apps/sierra-estates-realty/app/(en)/api/admin/whatsapp/schedule/route.ts',
      'apps/sierra-estates-realty/app/(en)/api/admin/whatsapp/direct-send/route.ts',
      'apps/sierra-estates-realty/app/(en)/api/admin/whatsapp/outbox/route.ts',
      'apps/sierra-estates-realty/app/(en)/api/webhooks/whatsapp/route.ts',
    ]) {
      expect(read(p)).toContain('gateOutbound');
    }
    expect(read('apps/sierra-estates-realty/app/(en)/api/webhooks/whatsapp/route.ts')).toContain('isOptOutText');
    expect(read('apps/sierra-estates-realty/app/(en)/api/webhooks/whatsapp/route.ts')).toContain("laylaScriptBody('opt_out')");
  });

  it('migration creates bot_scripts + opt_out with canonical unique identity', () => {
    const migration = read('supabase/migrations/20261122_056_layla_bot_scripts_and_opt_out.sql');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.bot_scripts');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.opt_out');
    expect(migration).toContain('CONSTRAINT opt_out_phone_normalized_uidx UNIQUE (phone_normalized)');
    expect(migration).toContain('ON CONFLICT (key) DO NOTHING');
    expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
  });

  it('admin UI: Bot Scripts (Layla) section mounted with opt-out sub-tab', () => {
    expect(read('apps/sierra-estates-realty/app/(en)/admin/AdminPortal.tsx')).toContain("case 'bot_scripts'");
    expect(read('apps/sierra-estates-realty/app/(en)/admin/views/BotScriptsView.tsx')).toContain('data-testid="opt-out-list"');
    expect(read('apps/sierra-estates-realty/lib/admin-nav-access.ts')).toContain('bot_scripts:');
  });
});

describe('7. loadActiveLaylaScripts — Supabase with seed fallback', () => {
  it('falls back to the seed when the table is empty (router never breaks)', async () => {
    getSupabaseAdminMock.mockImplementation(() => supabaseMock().client);
    const { scripts, source } = await loadActiveLaylaScripts();
    expect(scripts.length).toBe(13);
    expect(source).toBe('seed');
    const optOut = scripts.find((s) => s.key === 'opt_out');
    expect(optOut?.body_ar).toContain('بنجاح');
  });
});
