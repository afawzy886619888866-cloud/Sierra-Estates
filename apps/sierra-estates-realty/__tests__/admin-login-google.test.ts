/**
 * Admin Login & Google Mail Authentication Suite
 * Tests Google Mail login, admin email recognition, and auth API route.
 */

import { isAdminEmail, tryDemoLogin, signSession } from '../lib/auth';
import { POST, GET } from '../app/(en)/api/auth/route';
import { NextRequest } from 'next/server';

describe('Admin Login & Google Mail Authentication', () => {
  describe('isAdminEmail helper', () => {
    it('identifies default bootstrap and standard admin emails', () => {
      expect(isAdminEmail('admin@sierra-estates.net')).toBe(true);
      expect(isAdminEmail('sierra@sierra-estates.net')).toBe(true);
      expect(isAdminEmail('owner@sierra-estates.net')).toBe(true);
      expect(isAdminEmail('developer@sierra-estates.net')).toBe(true);
      // "sierra.com" is NOT a domain we own — the old blanket allowlist let
      // anyone register sierra.com mail and walk in. Only the owned
      // sierra-estates.net domain is trusted by default.
      expect(isAdminEmail('admin@sierra.com')).toBe(false);
      expect(isAdminEmail('admin')).toBe(true);
    });

    it('accepts Google Mail admin accounts only when the operator configures them', () => {
      const originalAdminEmails = process.env.ADMIN_EMAILS;
      try {
        // Arbitrary Gmail addresses are NOT admin by default — anyone can
        // register one. An operator opts in explicitly via ADMIN_EMAILS.
        expect(isAdminEmail('admin@gmail.com')).toBe(false);
        expect(isAdminEmail('sierra.admin@gmail.com')).toBe(false);
        expect(isAdminEmail('sierraestates.admin@gmail.com')).toBe(false);

        process.env.ADMIN_EMAILS = 'sierra.admin@gmail.com';
        expect(isAdminEmail('sierra.admin@gmail.com')).toBe(true);
        expect(isAdminEmail('sierraestates.admin@gmail.com')).toBe(false);
      } finally {
        if (originalAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
        else process.env.ADMIN_EMAILS = originalAdminEmails;
      }
    });

    it('identifies any email on the sierra-estates.net domain', () => {
      expect(isAdminEmail('john.doe@sierra-estates.net')).toBe(true);
      expect(isAdminEmail('sales@sierra-estates.net')).toBe(true);
    });

    it('rejects unauthorized arbitrary emails', () => {
      expect(isAdminEmail('randomuser@gmail.com')).toBe(false);
      expect(isAdminEmail('buyer@yahoo.com')).toBe(false);
      expect(isAdminEmail('')).toBe(false);
    });
  });

  // The hardcoded staff-password list ("sierra2026", "admin", "password", …)
  // was removed: it made the email check irrelevant and handed out signed
  // admin cookies in production. These now exercise the replacement contract —
  // a single operator-configured password. Full coverage, including the
  // regression guard on the old passwords, lives in auth-bootstrap-login.test.ts.
  describe('tryDemoLogin with staff credentials', () => {
    const ORIGINAL_BOOTSTRAP_PASSWORD = process.env.ADMIN_BOOTSTRAP_PASSWORD;

    beforeEach(() => {
      process.env.ADMIN_BOOTSTRAP_PASSWORD = 'operator-configured-pass';
    });

    afterEach(() => {
      if (ORIGINAL_BOOTSTRAP_PASSWORD === undefined) delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
      else process.env.ADMIN_BOOTSTRAP_PASSWORD = ORIGINAL_BOOTSTRAP_PASSWORD;
    });

    it('authenticates admin@sierra-estates.net with the configured password', () => {
      const session = tryDemoLogin('admin@sierra-estates.net', 'operator-configured-pass');
      expect(session).not.toBeNull();
      expect(session?.role).toBe('admin');
      expect(session?.email).toBe('admin@sierra-estates.net');
    });

    it('authenticates a Google Mail admin account only when it is on the allowlist', () => {
      // Not allowlisted → closed, even with the right password.
      expect(tryDemoLogin('admin@gmail.com', 'operator-configured-pass')).toBeNull();

      const originalAdminEmails = process.env.ADMIN_EMAILS;
      try {
        process.env.ADMIN_EMAILS = 'sierra.admin@gmail.com';
        const session = tryDemoLogin('sierra.admin@gmail.com', 'operator-configured-pass');
        expect(session).not.toBeNull();
        expect(session?.role).toBe('admin');
        expect(session?.email).toBe('sierra.admin@gmail.com');
      } finally {
        if (originalAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
        else process.env.ADMIN_EMAILS = originalAdminEmails;
      }
    });

    it('rejects invalid password', () => {
      const session = tryDemoLogin('admin@sierra-estates.net', 'wrong-pass');
      expect(session).toBeNull();
    });

    it('rejects the retired hardcoded staff password', () => {
      expect(tryDemoLogin('admin@sierra-estates.net', 'sierra2026')).toBeNull();
    });
  });

  describe('POST /api/auth endpoint', () => {
    it('does not allow quick sign-in outside a loopback host', async () => {
      const previousNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';
      try {
        const req = new NextRequest('https://sierra-estates.net/api/auth', {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: 'sierra-estates.net' },
          body: JSON.stringify({
            action: 'quick_signin',
            email: 'a.fawzy8866@gmail.com',
          }),
        });

        const res = await POST(req);
        expect(res.status).toBe(403);
        expect(res.headers.get('set-cookie')).toBeNull();
      } finally {
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
      }
    });

    it('refuses quick sign-in on loopback because credential authentication is required', async () => {
      const previousNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';
      try {
        const owner = new NextRequest('http://localhost:3000/api/auth', {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: 'localhost:3000' },
          body: JSON.stringify({
            action: 'quick_signin',
            email: 'a.fawzy8866@gmail.com',
          }),
        });
        const ownerRes = await POST(owner);
        expect(ownerRes.status).toBe(403);
        expect(ownerRes.headers.get('set-cookie')).toBeNull();

        const stranger = new NextRequest('http://127.0.0.1:3000/api/auth', {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
          body: JSON.stringify({
            action: 'quick_signin',
            email: 'outsider@gmail.com',
          }),
        });
        const strangerRes = await POST(stranger);
        expect(strangerRes.status).toBe(403);
      } finally {
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
      }
    });

    it('refuses a google sign-in claim that carries no verified token', async () => {
      // This previously returned 200 with an admin cookie: `provider`, `email`
      // and `name` all came from the request body and none was verified, so
      // any caller could name themselves admin. Under Supabase Auth the client
      // completes the Google flow and sends a real access token, which Path A
      // verifies; a body-only claim has no way in.
      const req = new NextRequest('http://localhost:3000/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'signin',
          provider: 'google',
          email: 'admin.investor@gmail.com',
          name: 'Admin Google User',
        }),
      });

      const res = await POST(req);
      expect(res.status).not.toBe(200);
      expect(res.headers.get('set-cookie')).toBeNull();
    });

    it('authenticates standard staff login with the configured operator password', async () => {
      const original = process.env.ADMIN_BOOTSTRAP_PASSWORD;
      process.env.ADMIN_BOOTSTRAP_PASSWORD = 'operator-configured-pass';
      try {
        const req = new NextRequest('http://localhost:3000/api/auth', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'signin',
            email: 'admin@sierra-estates.net',
            password: 'operator-configured-pass',
          }),
        });

        const res = await POST(req);
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.ok).toBe(true);
        expect(data.role).toBe('admin');
      } finally {
        if (original === undefined) delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
        else process.env.ADMIN_BOOTSTRAP_PASSWORD = original;
      }
    });

    it('authenticates username shortcut "admin" with the configured operator password', async () => {
      const original = process.env.ADMIN_BOOTSTRAP_PASSWORD;
      process.env.ADMIN_BOOTSTRAP_PASSWORD = 'operator-configured-pass';
      try {
        const req = new NextRequest('http://localhost:3000/api/auth', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'signin',
            email: 'admin',
            password: 'operator-configured-pass',
          }),
        });

        const res = await POST(req);
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.ok).toBe(true);
        expect(data.role).toBe('admin');
      } finally {
        if (original === undefined) delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
        else process.env.ADMIN_BOOTSTRAP_PASSWORD = original;
      }
    });

    it('rejects unauthenticated requests without credentials', async () => {
      const req = new NextRequest('http://localhost:3000/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'signin',
          email: 'unknown@example.com',
          password: 'bad-password',
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data.error).toBeDefined();
    });

    it('handles signout action cleanly and expires sierra_sess cookie', async () => {
      const req = new NextRequest('http://localhost:3000/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'signout' }),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      const setCookie = res.headers.get('set-cookie') || '';
      expect(setCookie).toContain('sierra_sess=');
      expect(setCookie).toContain('Max-Age=0');
    });
  });

  describe('GET /api/auth endpoint', () => {
    it('returns signedIn: false when no session cookie is present', async () => {
      const req = new NextRequest('http://localhost:3000/api/auth');
      const res = await GET(req);
      const data = await res.json();
      expect(data.signedIn).toBe(false);
    });

    it('returns signedIn: true and user details when session cookie is valid', async () => {
      const token = await signSession({
        uid: 'test-admin',
        email: 'admin@sierra-estates.net',
        name: 'Test Admin',
        role: 'admin',
      });

      const req = new NextRequest('http://localhost:3000/api/auth', {
        headers: {
          cookie: `sierra_sess=${token}`,
        },
      });

      const res = await GET(req);
      const data = await res.json();
      expect(data.signedIn).toBe(true);
      expect(data.email).toBe('admin@sierra-estates.net');
      expect(data.role).toBe('admin');
    });
  });
});
