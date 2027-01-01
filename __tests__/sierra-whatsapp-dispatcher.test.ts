/**
 * The four hard guardrails of the admin WhatsApp dispatcher, tested where a
 * mistake would be expensive: a non-admin caller, line-2, an owner's phone or
 * name in a message, and a send that happens without a preview and a jobId.
 *
 * Each test drives the real modules (no mocks of the logic under test) and only
 * fakes the two edges: the gateway sender and the CRM loader.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  authorizeDispatcherCaller,
  isAdminWhatsappNumber,
} from '@/lib/whatsapp/dispatch/authorize';
import {
  ForbiddenDispatchLineError,
  isForbiddenDispatchLine,
  resolveDailyCap,
  resolveDispatchLine,
} from '@/lib/whatsapp/dispatch/line-guard';
import {
  OFFICIAL_DISPATCH_FOOTER,
  findOwnerLeaks,
  sanitizeOutboundMessage,
} from '@/lib/whatsapp/dispatch/privacy-firewall';
import { isVerifiedR2PhotoUrl, PhotoGateError } from '@/lib/whatsapp/dispatch/photo-gate';
import { InMemoryDispatchJobStore, normalizePhone } from '@/lib/whatsapp/dispatch/job-store';
import { DEFAULT_DISPATCH_JOB_TTL_SEC, DispatchJobError, WhatsappDispatcher } from '@/lib/whatsapp/dispatch/service';
import type { DispatchSender, DispatchUnit } from '@/lib/whatsapp/dispatch/types';
import { SIERRA_WHATSAPP_DISPATCHER_MANIFEST } from '@/lib/openclaw/skills/sierra-whatsapp-dispatcher';

const R2 = 'https://media.sierra-estates.net/units/SE27S-HAYAT-6U-24M-01/01.jpg';

const OWNER_PHONE = '+201234567890';
const OWNER_NAME = 'Mahmoud El Sharkawy';

function unit(overrides: Partial<DispatchUnit> = {}): DispatchUnit {
  return {
    unitCode: 'SE27S-HAYAT-6U-24M-01',
    compound: 'Hayat',
    dealType: 'sale',
    propertyType: 'Apartment',
    bedrooms: 3,
    areaSqm: 145,
    price: 6_500_000,
    currency: 'EGP',
    status: 'available',
    month: '2026-11',
    photos: [R2],
    ownerPhone: OWNER_PHONE,
    Owner_Phone: OWNER_PHONE,
    ownerName: OWNER_NAME,
    ...overrides,
  };
}

/** The frozen clock every fixture dispatcher runs on, named so an assertion can
 *  measure against the same clock the dispatcher used rather than the wall. */
const FROZEN_NOW = new Date('2026-12-31T09:00:00.000Z').getTime();

function makeDispatcher(options: {
  units?: DispatchUnit[];
  env?: Record<string, string | undefined>;
  send?: DispatchSender;
  onSend?: (dispatcher: WhatsappDispatcher, index: number) => void;
  clock?: { now: () => Date };
}) {
  const store = new InMemoryDispatchJobStore();
  const sent: Array<{ line: string; phone: string; text: string }> = [];
  let sendIndex = 0;
  const send: DispatchSender =
    options.send ??
    (async (line, phone, text) => {
      sent.push({ line, phone, text });
      options.onSend?.(dispatcher, sendIndex);
      sendIndex += 1;
      return { ok: true, messageId: `msg_${sent.length}` };
    });

  const dispatcher: WhatsappDispatcher = new WhatsappDispatcher({
    store,
    send,
    env: {
      DISPATCH_SEND_DELAY_MIN_SEC: '0',
      DISPATCH_SEND_DELAY_MAX_SEC: '0',
      ...options.env,
    },
    now: options.clock?.now ?? (() => new Date(FROZEN_NOW)),
    sleep: async () => undefined,
    random: () => 0.5,
    newJobId: (() => {
      let n = 0;
      return () => `job_test_${++n}`;
    })(),
    loadUnit: async (unitCode) =>
      (options.units ?? [unit()]).find((u) => u.unitCode === unitCode) ?? null,
    loadCampaign: async () =>
      (options.units ?? [unit()]).map((u) => ({
        unit: u,
        recipients: [{ phone: '01000000001', name: 'Karim' }],
      })),
  });

  return { dispatcher, store, sent };
}

describe('discovery', () => {
  it('declares a skill manifest the registry can register', () => {
    expect(SIERRA_WHATSAPP_DISPATCHER_MANIFEST.id).toBe('sierra-whatsapp-dispatcher');
    expect(SIERRA_WHATSAPP_DISPATCHER_MANIFEST.name).toBe('Sierra WhatsApp Dispatcher');
    expect(SIERRA_WHATSAPP_DISPATCHER_MANIFEST.modelTier).toBe('fast');
    expect(SIERRA_WHATSAPP_DISPATCHER_MANIFEST.ownerFirewallRequired).toBe(true);
    // Admin-facing, not one of the COO's six roles.
    expect(SIERRA_WHATSAPP_DISPATCHER_MANIFEST.role).toBe('whatsapp_dispatcher');
    expect(SIERRA_WHATSAPP_DISPATCHER_MANIFEST.channel).toBe('internal');
  });
});

describe('guardrail 1 — admin only', () => {
  it('refuses a caller with no admin session and no allowlisted number', async () => {
    const result = await authorizeDispatcherCaller({
      senderNumber: '01099998888',
      env: { ADMIN_WHATSAPP_NUMBERS: '+201133892192' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(403);
      expect(result.error).toBe('admin_only');
    }
  });

  it('refuses a signed-in non-admin session and does not fall through to the number door', async () => {
    const result = await authorizeDispatcherCaller({
      senderNumber: '+201133892192',
      verifyAdminSession: async () => ({ authenticated: false, email: 'client@example.com' }),
      env: { ADMIN_WHATSAPP_NUMBERS: '+201133892192' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('admin_session_required');
  });

  it('accepts an authenticated admin session', async () => {
    const result = await authorizeDispatcherCaller({
      verifyAdminSession: async () => ({ authenticated: true, email: 'owner@sierra-estates.net' }),
      env: {},
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.context.method).toBe('admin_session');
  });

  it('accepts an allowlisted admin WhatsApp number in any Egyptian spelling', async () => {
    const env = { ADMIN_WHATSAPP_NUMBERS: '+20 113 389 2192, 01099998888' };
    expect(isAdminWhatsappNumber('01133892192', env)).toBe(true);
    expect(isAdminWhatsappNumber('+201133892192', env)).toBe(true);
    expect(isAdminWhatsappNumber('00201133892192', env)).toBe(true);
    expect(isAdminWhatsappNumber('+201000000000', env)).toBe(false);

    const result = await authorizeDispatcherCaller({ senderNumber: '01133892192', env });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.context.method).toBe('admin_whatsapp');
  });
});

describe('guardrail 2 — line-2 is forbidden', () => {
  it('throws when line-2 is configured in the environment', () => {
    expect(() => resolveDispatchLine(null, { DISPATCH_WHATSAPP_LINE: 'line-2' })).toThrow(
      ForbiddenDispatchLineError,
    );
  });

  it('throws when line-2 is passed explicitly, under any spelling', () => {
    for (const spelling of ['line-2', 'Line 2', 'LINE_2', 'line2', '2']) {
      expect(() => resolveDispatchLine(spelling, {})).toThrow(ForbiddenDispatchLineError);
      expect(isForbiddenDispatchLine(spelling)).toBe(true);
    }
  });

  it('defaults to line-3 and honours an explicit safe line', () => {
    expect(resolveDispatchLine(null, {})).toBe('line-3');
    expect(resolveDispatchLine(null, { DISPATCH_WHATSAPP_LINE: 'line-4' })).toBe('line-4');
    expect(resolveDispatchLine('line-5', { DISPATCH_WHATSAPP_LINE: 'line-4' })).toBe('line-5');
  });

  it('never builds a preview on line-2', async () => {
    const { dispatcher, store } = makeDispatcher({ env: { DISPATCH_WHATSAPP_LINE: 'line-2' } });
    await expect(
      dispatcher.previewSingleUnit({
        unitCode: 'SE27S-HAYAT-6U-24M-01',
        client: { phone: '01000000001' },
        requestedBy: 'owner',
      }),
    ).rejects.toThrow(ForbiddenDispatchLineError);
    expect(store.all()).toHaveLength(0);
  });
});

describe('guardrail 3 — privacy firewall and photo gate', () => {
  it('never lets the owner phone or owner name into the message', async () => {
    const { dispatcher } = makeDispatcher({});
    const preview = await dispatcher.previewSingleUnit({
      unitCode: 'SE27S-HAYAT-6U-24M-01',
      client: { phone: '01000000001', name: 'Karim' },
      requestedBy: 'owner',
    });

    const digits = preview.sampleMessage.replace(/\D/g, '');
    expect(digits).not.toContain(OWNER_PHONE.replace(/\D/g, '').slice(-10));
    expect(preview.sampleMessage.toLowerCase()).not.toContain('mahmoud');
    expect(preview.sampleMessage.toLowerCase()).not.toContain('sharkawy');
    expect(preview.sampleMessage).not.toMatch(/owner[_\s]?phone|owner[_\s]?name/i);
    expect(preview.sampleMessage).toContain(OFFICIAL_DISPATCH_FOOTER);
    expect(findOwnerLeaks(preview.sampleMessage, unit())).toEqual([]);
  });

  it('scrubs an owner phone and name that arrive inside the text itself', () => {
    const dirty = `Unit SE27S-HAYAT-6U-24M-01\nOwner_Phone: 0123 456 7890\nCall ${OWNER_NAME} directly on 01234567890`;
    const clean = sanitizeOutboundMessage(dirty, unit());
    expect(clean.replace(/\D/g, '')).not.toContain('1234567890');
    expect(clean.toLowerCase()).not.toContain('mahmoud');
    expect(clean).toContain(OFFICIAL_DISPATCH_FOOTER);
  });

  it('appends the footer exactly once', () => {
    const once = sanitizeOutboundMessage('Unit card body');
    const twice = sanitizeOutboundMessage(once);
    expect(twice.split(OFFICIAL_DISPATCH_FOOTER)).toHaveLength(2);
  });

  it('refuses a unit with no verified R2 photo', async () => {
    const { dispatcher } = makeDispatcher({
      units: [unit({ photos: ['https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/x.jpg'] })],
    });
    await expect(
      dispatcher.previewSingleUnit({
        unitCode: 'SE27S-HAYAT-6U-24M-01',
        client: { phone: '01000000001' },
        requestedBy: 'owner',
      }),
    ).rejects.toThrow(DispatchJobError);
    expect(isVerifiedR2PhotoUrl(R2)).toBe(true);
    expect(isVerifiedR2PhotoUrl('https://example.com/photo.jpg')).toBe(false);
    expect(() => {
      throw new PhotoGateError('SE27S-X', 'no verified Cloudflare R2 photo URL');
    }).toThrow(PhotoGateError);
  });
});

describe('guardrail 4 — preview sends zero, confirm needs a valid jobId', () => {
  it('returns the preview fields and sends nothing', async () => {
    const { dispatcher, sent } = makeDispatcher({});
    const preview = await dispatcher.previewSingleUnit({
      unitCode: 'SE27S-HAYAT-6U-24M-01',
      client: { phone: '01000000001', name: 'Karim' },
      requestedBy: 'owner',
    });
    expect(sent).toHaveLength(0);
    expect(preview.jobId).toBeTruthy();
    expect(preview.recipientCount).toBe(1);
    expect(preview.line).toBe('line-3');
    expect(preview.sampleMessage).toContain('SE27S-HAYAT-6U-24M-01');
    expect(preview.estimatedDurationSec).toBe(0);
    // THE EXPIRY IS MEASURED AGAINST THE DISPATCHER'S OWN CLOCK (2027-01-01).
    // This assertion used to read `> Date.now() - 86_400_000`, which mixes the
    // dispatcher's injected clock with the wall clock: the fixture freezes `now`
    // at 2026-12-31T09:00Z, so the assertion passed only while real time was
    // within a day of that date and started failing at 09:15Z on 1 January, a
    // day after the preview it was checking was minted. The service was never
    // wrong - `expiresAt` is `now + TTL` off the same clock - so the fix is here,
    // and it is stricter than what it replaces: the expiry must be the frozen
    // clock plus the configured TTL, exactly.
    expect(new Date(preview.expiresAt).getTime()).toBe(FROZEN_NOW + DEFAULT_DISPATCH_JOB_TTL_SEC * 1000);
    expect(new Date(preview.expiresAt).getTime()).toBeGreaterThan(FROZEN_NOW);
    expect(preview.photoCount).toBe(1);
  });

  it('mints an expiry in the future on a real clock, and confirms it', async () => {
    // The proof that the defect was in the assertion and not in the product: no
    // frozen clock, so this is the flow an owner actually drives.
    const { dispatcher, sent } = makeDispatcher({ clock: { now: () => new Date() } });
    const before = Date.now();
    const preview = await dispatcher.previewSingleUnit({
      unitCode: 'SE27S-HAYAT-6U-24M-01',
      client: { phone: '01000000001', name: 'Karim' },
      requestedBy: 'owner',
    });
    expect(new Date(preview.expiresAt).getTime()).toBeGreaterThan(before);
    expect(new Date(preview.expiresAt).getTime()).toBeGreaterThanOrEqual(
      before + DEFAULT_DISPATCH_JOB_TTL_SEC * 1000,
    );
    const status = await dispatcher.confirm({ jobId: preview.jobId, confirmedBy: 'owner' });
    expect(status.sent).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it('tells the admin an unknown jobId is an expired preview, not a typo', async () => {
    const { dispatcher, sent } = makeDispatcher({});
    await expect(
      dispatcher.confirm({ jobId: 'job_does_not_exist', confirmedBy: 'owner' }),
    ).rejects.toThrow(/preview expired and nothing was sent[\s\S]*Run the preview again/);
    expect(sent).toHaveLength(0);
    try {
      await dispatcher.confirm({ jobId: 'job_does_not_exist', confirmedBy: 'owner' });
    } catch (error) {
      expect((error as DispatchJobError).code).toBe('expired_preview');
    }
  });

  it('refuses an expired jobId', async () => {
    let now = new Date('2026-12-31T09:00:00.000Z');
    const { dispatcher, sent } = makeDispatcher({ clock: { now: () => now }, env: { DISPATCH_JOB_TTL_SECONDS: '60' } });
    const preview = await dispatcher.previewSingleUnit({
      unitCode: 'SE27S-HAYAT-6U-24M-01',
      client: { phone: '01000000001' },
      requestedBy: 'owner',
    });
    now = new Date('2026-12-31T09:05:00.000Z');
    await expect(dispatcher.confirm({ jobId: preview.jobId, confirmedBy: 'owner' })).rejects.toThrow(
      /expired/,
    );
    expect(sent).toHaveLength(0);
  });

  it('sends on confirm, logs every outcome, and refuses a second confirm', async () => {
    const { dispatcher, sent } = makeDispatcher({});
    const preview = await dispatcher.previewSingleUnit({
      unitCode: 'SE27S-HAYAT-6U-24M-01',
      client: { phone: '01000000001', name: 'Karim' },
      requestedBy: 'owner',
    });
    const status = await dispatcher.confirm({ jobId: preview.jobId, confirmedBy: 'owner' });
    expect(sent).toHaveLength(1);
    expect(status.sent).toBe(1);
    expect(status.failed).toBe(0);
    expect(status.outcomes[0]).toMatchObject({
      jobId: preview.jobId,
      unitCode: 'SE27S-HAYAT-6U-24M-01',
      status: 'sent',
    });
    expect(status.outcomes[0].at).toBeTruthy();
    await expect(dispatcher.confirm({ jobId: preview.jobId, confirmedBy: 'owner' })).rejects.toThrow(
      /already confirmed/,
    );
    expect(sent).toHaveLength(1);
  });

  it('enforces the daily cap and deduplicates recipients', async () => {
    const { dispatcher } = makeDispatcher({
      env: { DISPATCH_DAILY_CAP: '1' },
      units: [unit()],
    });
    const preview = await dispatcher.previewSingleUnit({
      unitCode: 'SE27S-HAYAT-6U-24M-01',
      client: { phone: '01000000001' },
      requestedBy: 'owner',
    });
    expect(preview.recipientCount).toBe(1);

    // Two more recipients for the same unit arrive as a campaign.
    const campaign = await dispatcher.previewCampaign({
      filter: { source: 'crm' },
      requestedBy: 'owner',
    });
    expect(campaign.recipientCount).toBe(1);

    await dispatcher.confirm({ jobId: preview.jobId, confirmedBy: 'owner' });
    const status = await dispatcher.confirm({ jobId: campaign.jobId, confirmedBy: 'owner' });
    expect(status.sent).toBe(0);
    expect(status.skipped).toBe(1);
    expect(status.outcomes[0].error).toBe('daily_cap_reached');
    expect(resolveDailyCap({ DISPATCH_DAILY_CAP: '1' })).toBe(1);
    expect(resolveDailyCap({})).toBe(50);
  });

  it('refuses a CRM batch whose units carry no client phone, and says what to do', async () => {
    const store = new InMemoryDispatchJobStore();
    const dispatcher = new WhatsappDispatcher({
      store,
      send: async () => ({ ok: true }),
      env: { DISPATCH_SEND_DELAY_MIN_SEC: '0', DISPATCH_SEND_DELAY_MAX_SEC: '0' },
      sleep: async () => undefined,
      loadCampaign: async () => [{ unit: unit(), recipients: [] }],
    });
    await expect(
      dispatcher.previewCampaign({ filter: { source: 'crm' }, requestedBy: 'owner' }),
    ).rejects.toThrow(/no client phone[\s\S]*clientPhones[\s\S]*client_phone/);
    expect(store.all()).toHaveLength(0);
  });

  it('pairs clientPhones with units in row order, and refuses a count mismatch', async () => {
    const store = new InMemoryDispatchJobStore();
    const dispatcher = new WhatsappDispatcher({
      store,
      send: async () => ({ ok: true }),
      env: { DISPATCH_SEND_DELAY_MIN_SEC: '0', DISPATCH_SEND_DELAY_MAX_SEC: '0' },
      sleep: async () => undefined,
      loadCampaign: async () => [
        { unit: unit({ unitCode: 'SE27S-HAYAT-6U-24M-01' }), recipients: [] },
        { unit: unit({ unitCode: 'SE27S-HAYAT-6U-24M-02' }), recipients: [] },
      ],
    });
    await expect(
      dispatcher.previewCampaign({
        filter: { source: 'crm' },
        requestedBy: 'owner',
        clientPhones: ['01000000001'],
      }),
    ).rejects.toThrow(/counts must match/);

    const preview = await dispatcher.previewCampaign({
      filter: { source: 'crm' },
      requestedBy: 'owner',
      clientPhones: ['01000000001', '01000000002'],
    });
    expect(preview.recipientCount).toBe(2);
    expect(preview.sampleMessage).toContain('SE27S-HAYAT-6U-24M-01');
  });

  it('deduplicates the same phone for the same unit inside one campaign', async () => {
    const store = new InMemoryDispatchJobStore();
    const dispatcher = new WhatsappDispatcher({
      store,
      send: async () => ({ ok: true }),
      env: { DISPATCH_SEND_DELAY_MIN_SEC: '0', DISPATCH_SEND_DELAY_MAX_SEC: '0' },
      sleep: async () => undefined,
      loadCampaign: async () => [
        { unit: unit(), recipients: [{ phone: '01000000001' }, { phone: '+201000000001' }] },
      ],
    });
    const preview = await dispatcher.previewCampaign({ filter: { source: 'crm' }, requestedBy: 'owner' });
    expect(preview.recipientCount).toBe(1);
    expect(preview.skipped.map((s) => s.reason)).toContain('duplicate_recipient');
    expect(normalizePhone('+201000000001')).toBe(normalizePhone('01000000001'));
  });

  it('stops a running campaign by jobId and logs the rest as skipped', async () => {
    let dispatcherRef: WhatsappDispatcher | null = null;
    const store = new InMemoryDispatchJobStore();
    const dispatcher = new WhatsappDispatcher({
      store,
      env: { DISPATCH_SEND_DELAY_MIN_SEC: '0', DISPATCH_SEND_DELAY_MAX_SEC: '0' },
      sleep: async () => undefined,
      send: async () => {
        // Admin hits STOP while the first send is in flight.
        const current = store.all()[0];
        if (current) await dispatcherRef?.stop(current.jobId);
        return { ok: true, messageId: 'msg_1' };
      },
      loadCampaign: async () => [
        {
          unit: unit(),
          recipients: [{ phone: '01000000001' }, { phone: '01000000002' }, { phone: '01000000003' }],
        },
      ],
    });
    dispatcherRef = dispatcher;

    const preview = await dispatcher.previewCampaign({ filter: { source: 'crm' }, requestedBy: 'owner' });
    expect(preview.recipientCount).toBe(3);
    const status = await dispatcher.confirm({ jobId: preview.jobId, confirmedBy: 'owner' });
    expect(status.status).toBe('stopped');
    expect(status.sent).toBe(1);
    expect(status.skipped).toBe(2);
    expect(status.outcomes.filter((o) => o.error === 'stopped_by_admin')).toHaveLength(2);
  });

  it('reports sent, failed, skipped and replied counts for a job', async () => {
    const store = new InMemoryDispatchJobStore();
    const dispatcher = new WhatsappDispatcher({
      store,
      env: { DISPATCH_SEND_DELAY_MIN_SEC: '0', DISPATCH_SEND_DELAY_MAX_SEC: '0' },
      sleep: async () => undefined,
      send: async (_line, phone) => (phone.endsWith('2') ? { ok: false, error: 'gateway_down' } : { ok: true }),
      countReplies: async () => 1,
      loadCampaign: async () => [
        { unit: unit(), recipients: [{ phone: '01000000001' }, { phone: '01000000002' }] },
      ],
    });
    const preview = await dispatcher.previewCampaign({ filter: { source: 'crm' }, requestedBy: 'owner' });
    const status = await dispatcher.confirm({ jobId: preview.jobId, confirmedBy: 'owner' });
    expect(status).toMatchObject({ sent: 1, failed: 1, skipped: 0, replied: 1, pending: 0 });
  });
});
