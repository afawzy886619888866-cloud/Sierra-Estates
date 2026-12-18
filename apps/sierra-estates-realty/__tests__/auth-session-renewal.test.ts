/**
 * Tests: the sliding session — "log in once and never be asked again".
 *
 * Owner direction 2026-12-18. The contract these encode, in his words:
 *   - once he has logged in he does not want to be asked again;
 *   - that must hold for a real person opening the portal, not for a session
 *     that is simply never checked;
 *   - and it must not become a way to stay signed in as somebody else, or as
 *     a role the person no longer holds.
 *
 * So the honest properties are:
 *   1. a session inside its window is honoured, and one past it is not;
 *   2. once half the window has passed the session is renewed, so using the
 *      portal extends it instead of logging him out mid-work;
 *   3. renewal carries the verified claims verbatim — it can never upgrade a
 *      role, change a uid or invent a scope;
 *   4. an expired session is not renewable: renewal only ever follows a
 *      successful signature check;
 *   5. the cookie's maxAge matches the window the token actually carries.
 */
import type { Role, Session } from '../lib/types';

const ENV_KEYS = ['SESSION_SECRET', 'SESSION_TTL_MS', 'SESSION_TTL_DAYS'] as const;
const ORIGINAL: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) ORIGINAL[k] = process.env[k];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function setNodeEnv(value: string | undefined) {
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
}

async function loadAuth() {
  setNodeEnv('test');
  jest.resetModules();
  process.env.SESSION_SECRET = 'renewal-test-key';
  return import('../lib/auth');
}

const SESSION: Omit<Session, 'exp'> = {
  uid: 'u-1',
  email: 'owner@sierra-estates.net',
  name: 'Ahmed Fawzy — Owner & CEO',
  role: 'superadmin' as Role,
};

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  jest.useRealTimers();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (ORIGINAL[k] === undefined) delete process.env[k];
    else process.env[k] = ORIGINAL[k] as string;
  }
  jest.useRealTimers();
});

describe('session window', () => {
  it('defaults to 30 days so a normal working month never asks again', async () => {
    const { sessionTtlMs } = await loadAuth();
    expect(sessionTtlMs()).toBe(30 * DAY);
  });

  it('lets an operator set the window in days, and a test set it in ms', async () => {
    process.env.SESSION_TTL_DAYS = '7';
    const { sessionTtlMs } = await loadAuth();
    expect(sessionTtlMs()).toBe(7 * DAY);

    process.env.SESSION_TTL_MS = String(HOUR);
    const again = await loadAuth();
    expect(again.sessionTtlMs()).toBe(HOUR);
  });

  it('signs the issue time and the expiry one window apart', async () => {
    process.env.SESSION_TTL_MS = String(12 * HOUR);
    const { signSession, verifySession, sessionIssuedAt } = await loadAuth();

    const before = Date.now();
    const token = await signSession(SESSION);
    const verified = (await verifySession(token))!;

    expect(verified.iat).toBeGreaterThanOrEqual(before);
    expect(verified.exp - verified.iat).toBe(12 * HOUR);
    expect(sessionIssuedAt(verified)).toBe(verified.iat);
  });

  it('dates a cookie signed before iat existed by its expiry, not as fresh', async () => {
    process.env.SESSION_TTL_MS = String(HOUR);
    const { sessionIssuedAt } = await loadAuth();
    const legacy = { ...SESSION, exp: Date.now() + 10 * 60 * 1000 } as Session;
    expect(sessionIssuedAt(legacy)).toBe(legacy.exp - HOUR);
  });
});

describe('renewal trigger', () => {
  it('does not renew a session in its first half', async () => {
    process.env.SESSION_TTL_MS = String(HOUR);
    const { signSession, verifySession, sessionNeedsRenewal } = await loadAuth();
    const sess = (await verifySession(await signSession(SESSION)))!;

    expect(sessionNeedsRenewal(sess)).toBe(false);
    expect(sessionNeedsRenewal(sess, Date.now() + 29 * 60 * 1000)).toBe(false);
  });

  it('renews a session once half the window has passed', async () => {
    process.env.SESSION_TTL_MS = String(HOUR);
    const { signSession, verifySession, sessionNeedsRenewal } = await loadAuth();
    const sess = (await verifySession(await signSession(SESSION)))!;

    expect(sessionNeedsRenewal(sess, Date.now() + 30 * 60 * 1000)).toBe(true);
    expect(sessionNeedsRenewal(sess, Date.now() + 55 * 60 * 1000)).toBe(true);
  });
});

describe('renewal keeps him signed in across the original expiry', () => {
  it('a renewed session outlives the token it came from', async () => {
    process.env.SESSION_TTL_MS = String(HOUR);
    const { signSession, verifySession, sessionNeedsRenewal, renewSession } = await loadAuth();

    const t0 = new Date('2026-12-18T09:00:00Z');
    jest.useFakeTimers().setSystemTime(t0);
    const first = await signSession(SESSION);
    expect(await verifySession(first)).not.toBeNull();

    // 40 minutes in: still valid, past half the window, so the portal renews.
    jest.setSystemTime(new Date(t0.getTime() + 40 * 60 * 1000));
    const sess = (await verifySession(first))!;
    expect(sessionNeedsRenewal(sess)).toBe(true);
    const renewed = await renewSession(sess);

    // 80 minutes in — well past the ORIGINAL one-hour expiry — he is still in.
    jest.setSystemTime(new Date(t0.getTime() + 80 * 60 * 1000));
    expect(await verifySession(first)).toBeNull();
    expect(await verifySession(renewed)).not.toBeNull();
  });

  it('an expired session is not renewable at all — he signs in again', async () => {
    process.env.SESSION_TTL_MS = String(HOUR);
    const { signSession, verifySession } = await loadAuth();

    const t0 = new Date('2026-12-18T09:00:00Z');
    jest.useFakeTimers().setSystemTime(t0);
    const token = await signSession(SESSION);

    jest.setSystemTime(new Date(t0.getTime() + HOUR + 1000));
    expect(await verifySession(token)).toBeNull();
  });
});

describe('renewal cannot change who he is', () => {
  it('carries uid, email, role and scope verbatim', async () => {
    process.env.SESSION_TTL_MS = String(HOUR);
    const { signSession, verifySession, renewSession } = await loadAuth();

    const scope = { developers: ['Palm Hills'], compounds: ['Mountain View iCity'] };
    const sess = (await verifySession(
      await signSession({ ...SESSION, role: 'partner' as Role, scope }),
    ))!;
    const renewed = (await verifySession(await renewSession(sess)))!;

    expect(renewed.uid).toBe(SESSION.uid);
    expect(renewed.email).toBe(SESSION.email);
    expect(renewed.role).toBe('partner');
    expect(renewed.scope).toEqual(scope);
  });

  it('never upgrades a role, however many times it is renewed', async () => {
    process.env.SESSION_TTL_MS = String(HOUR);
    const { signSession, verifySession, renewSession } = await loadAuth();

    let sess = (await verifySession(
      await signSession({ ...SESSION, role: 'viewer' as Role }),
    ))!;
    for (let i = 0; i < 5; i++) {
      sess = (await verifySession(await renewSession(sess)))!;
    }
    expect(sess.role).toBe('viewer');
  });

  it('refuses a forged session before renewal can see it', async () => {
    process.env.SESSION_TTL_MS = String(HOUR);
    const { signSession, verifySession } = await loadAuth();

    const token = await signSession({ ...SESSION, role: 'viewer' as Role });
    const [body, sig] = token.split('.');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8'));
    payload.role = 'superadmin';
    const forged = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;

    // The route only renews a session that verified, so this never gets there.
    expect(await verifySession(forged)).toBeNull();
  });
});

describe('the cookie matches the token', () => {
  it('sets maxAge to the same window the token is signed with', async () => {
    process.env.SESSION_TTL_MS = String(7 * DAY);
    const { cookieOpts, sessionTtlMs, signSession, verifySession } = await loadAuth();

    expect(cookieOpts('admin.sierra-estates.net').maxAge).toBe(Math.floor(7 * DAY / 1000));

    const sess = (await verifySession(await signSession(SESSION)))!;
    expect(sess.exp - Date.now()).toBeLessThanOrEqual(sessionTtlMs());
  });
});
