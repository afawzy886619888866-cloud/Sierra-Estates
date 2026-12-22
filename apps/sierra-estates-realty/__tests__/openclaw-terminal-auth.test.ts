/**
 * Auth tests: POST /api/openclaw-terminal.
 *
 * Context (2026-12-18): the route required APP_CHECK_SECRET and that secret was
 * never set on the Worker, so every question from the admin's OpenClaw tab came
 * back 503 "Server attestation is not configured" — the terminal could not
 * answer anything, even for a signed-in admin. The route now also accepts a
 * verified ADMIN session.
 *
 * What must not change: an anonymous caller still gets nothing. No attestation
 * and no admin session means the attestation failure (503 when the secret is
 * unset, 401 when the header is missing or wrong), and the model is never
 * called.
 */
import { NextRequest } from 'next/server';

const verifyAppCheck = jest.fn();
const verifyAdminRequest = jest.fn();
const rememberUnified = jest.fn();
const getBrainSnapshot = jest.fn();
const resolveCandidates = jest.fn();

jest.mock('@/lib/server/app-check', () => ({
  verifyAppCheck: (...a: unknown[]) => verifyAppCheck(...a),
}));

jest.mock('@/lib/server/auth-guard', () => {
  const { NextResponse } = require('next/server');
  return {
    verifyAdminRequest: (...a: unknown[]) => verifyAdminRequest(...a),
    unauthorizedResponse: (message: string) => NextResponse.json({ error: message }, { status: 401 }),
  };
});

jest.mock('@/lib/server/rate-limit', () => ({
  applyRateLimit: async () => null,
  publicEndpointLimiter: {},
}));

jest.mock('@/lib/llm/agent-router', () => ({
  resolveCandidates: (...a: unknown[]) => resolveCandidates(...a),
  getApiFactoryQuotaSummary: async () => null,
}));

jest.mock('@/lib/services/memory-service', () => ({
  MemoryService: {
    getBrainSnapshot: (...a: unknown[]) => getBrainSnapshot(...a),
    rememberUnified: (...a: unknown[]) => rememberUnified(...a),
  },
}));

jest.mock('@/lib/server/gemini-embeddings', () => ({
  isGeminiEmbeddingConfigured: () => false,
  embedQuery768: async () => [],
}));

jest.mock('@/lib/server/web-search', () => ({
  isWebSearchConfigured: () => false,
  webSearch: async () => ({ available: false, hits: [] }),
}));

jest.mock('@sierra-estates/db', () => ({
  isSupabaseAdminConfigured: () => false,
  getSupabaseAdmin: () => {
    throw new Error('no db in this test');
  },
}));

import { POST } from '../app/(en)/api/openclaw-terminal/route';

function post(body: unknown = { prompt: 'what is on the map?' }): NextRequest {
  return new NextRequest('https://admin.sierra-estates.net/api/openclaw-terminal', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  } as any);
}

/** The response a route returns when APP_CHECK_SECRET is unset. */
function attestationUnconfigured() {
  const { NextResponse } = require('next/server');
  return {
    isValid: false,
    errorResponse: NextResponse.json(
      { error: 'Server attestation is not configured (APP_CHECK_SECRET unset).' },
      { status: 503 },
    ),
  };
}

/** The response a route returns when the secret is set but no header arrived. */
function attestationMissing() {
  const { NextResponse } = require('next/server');
  return {
    isValid: false,
    errorResponse: NextResponse.json(
      { error: 'Unauthorized: Missing security attestation.' },
      { status: 401 },
    ),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  resolveCandidates.mockResolvedValue([]);
  getBrainSnapshot.mockRejectedValue(new Error('no brain in this test'));
  rememberUnified.mockResolvedValue(undefined);
});

describe('anonymous callers are still refused', () => {
  it('returns 503 and never reaches the model when attestation is unconfigured and there is no admin session', async () => {
    verifyAppCheck.mockResolvedValue(attestationUnconfigured());
    verifyAdminRequest.mockResolvedValue({ authenticated: false, method: 'none' });

    const res = await POST(post());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain('Server attestation is not configured');
    expect(resolveCandidates).not.toHaveBeenCalled();
    expect(rememberUnified).not.toHaveBeenCalled();
  });

  it('returns 401 and never reaches the model when the attestation header is missing', async () => {
    verifyAppCheck.mockResolvedValue(attestationMissing());
    verifyAdminRequest.mockResolvedValue({ authenticated: false, method: 'none' });

    const res = await POST(post());
    expect(res.status).toBe(401);
    expect(resolveCandidates).not.toHaveBeenCalled();
    expect(rememberUnified).not.toHaveBeenCalled();
  });

  it('refuses a session that is authenticated but not an admin', async () => {
    verifyAppCheck.mockResolvedValue(attestationUnconfigured());
    // verifyAdminRequest already returns authenticated:false for a partner or a
    // non-admin role; the route must treat that exactly like no session.
    verifyAdminRequest.mockResolvedValue({ authenticated: false, method: 'none' });

    const res = await POST(post());
    expect(res.status).toBe(503);
    expect(resolveCandidates).not.toHaveBeenCalled();
  });
});

describe('the two ways in', () => {
  it('accepts a verified admin session even when the attestation secret is unset', async () => {
    verifyAppCheck.mockResolvedValue(attestationUnconfigured());
    verifyAdminRequest.mockResolvedValue({ authenticated: true, method: 'session-cookie', role: 'admin', email: 'owner@sierra-estates.net' });

    const res = await POST(post());
    // It got past auth: with no provider configured in this test the route
    // answers honestly instead of refusing, which is the whole point.
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(String(body.reply)).toContain('not configured');
    expect(resolveCandidates).toHaveBeenCalled();
  });

  it('still accepts an attested client without any admin session', async () => {
    verifyAppCheck.mockResolvedValue({ isValid: true });
    verifyAdminRequest.mockResolvedValue({ authenticated: false, method: 'none' });

    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(verifyAdminRequest).not.toHaveBeenCalled();
  });
});
