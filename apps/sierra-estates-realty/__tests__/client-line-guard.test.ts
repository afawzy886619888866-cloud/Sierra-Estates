import { chooseSessions, isClientPurpose } from '@/lib/server/client-line-guard';

describe('client-line guard', () => {
  const env = { WHATSAPP_CLIENT_SESSION: 'line-5' } as NodeJS.ProcessEnv;

  test('client purposes use only the client line', () => {
    expect(isClientPurpose('client-brief-nov')).toBe(true);
    expect(chooseSessions('client-brief-nov', ['line-1', 'line-3'], env)).toEqual({ sessions: ['line-5'] });
  });
  test('client purposes fail closed when the client line is not configured', () => {
    expect(chooseSessions('client-brief-nov', ['line-1'], {} as NodeJS.ProcessEnv).error).toMatch(/client_line_not_configured/);
  });
  test('owner/broker purposes never ride the client line', () => {
    expect(chooseSessions('broker-outreach-nov', ['line-1', 'line-5', 'line-3'], env)).toEqual({ sessions: ['line-1', 'line-3'] });
    const fromEnv = { ...env, OPENWA_SESSION_IDS: 'line-1,line-5,line-6' } as NodeJS.ProcessEnv;
    expect(chooseSessions('owner-negotiation', undefined, fromEnv)).toEqual({ sessions: ['line-1', 'line-6'] });
  });
});
