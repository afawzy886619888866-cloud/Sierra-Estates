jest.mock('server-only', () => ({}), { virtual: true });

import {
  openclawSalesMode,
  isOpenClawAllowedSalesLine,
} from '../openclaw-sales-arena';

const ENV_KEYS = [
  'WHATSAPP_PROVIDER',
  'OPENCLAW_SALES_MODE',
  'OPENCLAW_SALES_LIVE_APPROVED',
  'OPENCLAW_SALES_ALLOWED_SESSIONS',
  'OPENCLAW_SALES_ALLOWED_NUMBERS',
  'HERMES_CLIENT_REPLIES_ALLOWED_SESSIONS',
  'HERMES_CLIENT_REPLIES_ALLOWED_NUMBERS',
] as const;

describe('openclaw-sales-arena 2x2 parallel routing guards', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    process.env.WHATSAPP_PROVIDER = 'openwa';
    process.env.HERMES_CLIENT_REPLIES_ALLOWED_SESSIONS = 'line-2,line-3';
    process.env.HERMES_CLIENT_REPLIES_ALLOWED_NUMBERS = '201133892192,201031622600';
    process.env.OPENCLAW_SALES_ALLOWED_SESSIONS = 'line-4,line-5';
    process.env.OPENCLAW_SALES_ALLOWED_NUMBERS = '201092048333,201061399688';
    delete process.env.OPENCLAW_SALES_MODE;
    delete process.env.OPENCLAW_SALES_LIVE_APPROVED;
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('fails closed to off unless explicitly configured and live-approved', () => {
    expect(openclawSalesMode()).toBe('off');
    process.env.OPENCLAW_SALES_MODE = 'shadow';
    expect(openclawSalesMode()).toBe('shadow');
    process.env.OPENCLAW_SALES_MODE = 'live';
    expect(openclawSalesMode()).toBe('off'); // missing live approval
    process.env.OPENCLAW_SALES_LIVE_APPROVED = '1';
    expect(openclawSalesMode()).toBe('live');
  });

  it('allows OpenClaw ONLY on line-4 and line-5 and blocks Hermes lines line-2 and line-3', () => {
    expect(isOpenClawAllowedSalesLine({ sessionId: 'line-4' })).toBe(true);
    expect(isOpenClawAllowedSalesLine({ sessionId: 'line-5' })).toBe(true);
    expect(isOpenClawAllowedSalesLine({ sessionId: 'line-2' })).toBe(false);
    expect(isOpenClawAllowedSalesLine({ sessionId: 'line-3' })).toBe(false);
    expect(isOpenClawAllowedSalesLine({ sessionId: 'line-1' })).toBe(false);
  });

  it('enforces anti-collision if an overlapping session is accidentally placed in both allowlists', () => {
    process.env.OPENCLAW_SALES_ALLOWED_SESSIONS = 'line-2,line-4,line-5';
    expect(isOpenClawAllowedSalesLine({ sessionId: 'line-2' })).toBe(false);
    expect(isOpenClawAllowedSalesLine({ sessionId: 'line-4' })).toBe(true);
  });

  it('allows OpenClaw phone numbers (+201092048333, +201061399688) and blocks Hermes numbers under non-openwa provider', () => {
    process.env.WHATSAPP_PROVIDER = 'twilio';
    expect(isOpenClawAllowedSalesLine({ businessNumber: '+20 1092048333' })).toBe(true);
    expect(isOpenClawAllowedSalesLine({ businessNumber: '201061399688' })).toBe(true);
    expect(isOpenClawAllowedSalesLine({ businessNumber: '201133892192' })).toBe(false);
    expect(isOpenClawAllowedSalesLine({ businessNumber: '201031622600' })).toBe(false);
  });
});
