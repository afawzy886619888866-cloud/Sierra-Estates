/**
 * Client-request email notifier (lib/services/EmailNotifier.ts).
 *
 * The owner asked for an email on every new client request. These tests pin
 * the two things that matter: the email carries the fields he asked for, and
 * a missing transport reports `ok:false` instead of pretending it sent.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import {
  ADMIN_CLIENT_REQUESTS_URL,
  buildClientRequestEmail,
  clientRequestEmailRows,
  resolveClientRequestRecipient,
  sendClientRequestEmail,
} from '@/lib/services/EmailNotifier';

const sample = {
  requestCode: 'CR-2026-0042',
  clientName: 'Mona Adel',
  phone: '+201012345678',
  email: 'mona@example.com',
  transactionType: 'Sale',
  propertyType: 'Apartment',
  compoundZone: 'Mivida',
  budgetEgp: 8_500_000,
  areaSqm: 190,
  bedrooms: 3,
  promoApplied: 'Black Friday (25% off)',
  notes: 'Wants a garden view',
  matchedUnitCodes: ['MIV-F5', 'MIV-B2'],
  source: 'website_inquiry',
};

const ENV_KEYS = ['CLIENT_REQUEST_EMAIL_TO', 'ADMIN_NOTIFY_EMAIL', 'ADMIN_EMAILS', 'RESEND_API_KEY', 'SHEETS_WEBAPP_URL', 'APPS_SCRIPT_URL'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('buildClientRequestEmail', () => {
  it('carries who asked, what they want, the request code and the admin link', () => {
    const built = buildClientRequestEmail(sample);
    const rows = clientRequestEmailRows(sample);
    const labels = rows.map((row) => row.label);

    expect(labels).toEqual(
      expect.arrayContaining([
        'Request code',
        'Client',
        'Phone',
        'Mode',
        'Compound / zone',
        'Bedrooms',
        'Budget',
        'Matched units',
      ]),
    );
    expect(rows).toContainEqual({ label: 'Request code', value: 'CR-2026-0042' });
    expect(rows).toContainEqual({ label: 'Mode', value: 'Sale' });
    expect(rows).toContainEqual({ label: 'Compound / zone', value: 'Mivida' });
    expect(rows).toContainEqual({ label: 'Budget', value: '8,500,000 EGP' });
    expect(rows).toContainEqual({ label: 'Matched units', value: 'MIV-F5, MIV-B2' });

    expect(built.subject).toContain('CR-2026-0042');
    expect(built.subject).toContain('Mona Adel');
    expect(built.html).toContain(ADMIN_CLIENT_REQUESTS_URL);
    expect(built.text).toContain(ADMIN_CLIENT_REQUESTS_URL);
    expect(built.text).toContain('MIV-F5, MIV-B2');
  });

  it('escapes values that reach the HTML body', () => {
    const built = buildClientRequestEmail({
      ...sample,
      clientName: '<script>alert(1)</script>',
      notes: 'a & b "quoted"',
    });
    expect(built.html).not.toContain('<script>alert(1)</script>');
    expect(built.html).toContain('&lt;script&gt;');
    expect(built.html).toContain('a &amp; b &quot;quoted&quot;');
  });

  it('omits optional rows that have no value', () => {
    const rows = clientRequestEmailRows({
      requestCode: 'CR-1',
      clientName: 'Sara',
      phone: '+201000000000',
      transactionType: 'Rent',
    });
    const labels = rows.map((row) => row.label);
    expect(labels).not.toContain('Compound / zone');
    expect(labels).not.toContain('Budget');
    expect(labels).not.toContain('Matched units');
  });
});

describe('resolveClientRequestRecipient', () => {
  it('prefers the explicit recipient', () => {
    process.env.CLIENT_REQUEST_EMAIL_TO = 'owner@example.com';
    process.env.ADMIN_NOTIFY_EMAIL = 'alerts@example.com';
    expect(resolveClientRequestRecipient()).toBe('owner@example.com');
  });

  it('has no built-in fallback address: unset means no recipient', () => {
    process.env.ADMIN_NOTIFY_EMAIL = 'alerts@example.com';
    process.env.ADMIN_EMAILS = 'first@example.com,second@example.com';
    delete process.env.CLIENT_REQUEST_EMAIL_TO;
    expect(resolveClientRequestRecipient()).toBe('');
  });
});

describe('sendClientRequestEmail', () => {
  it('reports every transport it could not use instead of a fake success', async () => {
    process.env.CLIENT_REQUEST_EMAIL_TO = 'owner@example.com';
    const result = await sendClientRequestEmail(sample);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('cloudflare_email_binding_missing');
    expect(result.error).toContain('resend_not_configured');
    expect(result.error).toContain('apps_script_not_configured');
  });

  it('sends nothing and says why when CLIENT_REQUEST_EMAIL_TO is missing', async () => {
    const result = await sendClientRequestEmail(sample);
    expect(result.ok).toBe(false);
    expect(result.to).toBe('');
    expect(result.error).toBe('client_request_email_to_not_configured');
  });
});
