/**
 * Workflow 10 (whatsapp-dispatch) — operating window, honest failure exit,
 * and Telegram failure alerting regression tests.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import * as fs from 'node:fs';
import { spawn } from 'node:child_process';
import * as path from 'node:path';

const DISPATCH = path.join(__dirname, '..', '10-whatsapp-dispatch', 'dispatch.js');

let server: http.Server;
let baseUrl = '';
let telegramAlerts: Array<{ url: string; body: Record<string, unknown> }> = [];
let queueRows: Array<Record<string, unknown>> = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};

      // Stub Telegram Bot API
      if (url.pathname.startsWith('/bot') && url.pathname.endsWith('/sendMessage')) {
        telegramAlerts.push({ url: url.pathname, body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { message_id: 1 } }));
        return;
      }

      // Stub OpenWA Gateway
      if (url.pathname === '/api/sessions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ id: 'line-1', name: 'line-1', status: 'ready', phone: '201000000001' }]));
        return;
      }
      if (url.pathname.endsWith('/messages/send-text')) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forbidden_token_mismatch' }));
        return;
      }

      // Stub Supabase REST
      if (url.pathname === '/rest/v1/opt_out') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([]));
        return;
      }
      if (url.pathname === '/rest/v1/suppressed_numbers') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([]));
        return;
      }
      if (url.pathname === '/rest/v1/whatsapp_queue' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(queueRows));
        return;
      }
      if (url.pathname === '/rest/v1/whatsapp_queue' && req.method === 'PATCH') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([]));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'not stubbed' }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function runDispatch(extraEnv: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [DISPATCH], {
      env: {
        ...process.env,
        SUPABASE_URL: baseUrl,
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        WHATSAPP_API_URL: baseUrl,
        WHATSAPP_API_TOKEN: 'test-operator-key',
        OPENWA_ADMIN_API_KEY: 'test-admin-key',
        OPENWA_SESSION_ID: 'line-1',
        OPENWA_SESSION_IDS: '',
        TELEGRAM_API_BASE_URL: baseUrl,
        TELEGRAM_BOT_TOKEN: '999999:test-telegram-token',
        TELEGRAM_ADMIN_CHAT_ID: '987654321',
        TELEGRAM_CHAT_ID: '987654321',
        WHATSAPP_QUEUE_EXPIRE_DAYS: '365',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

describe('whatsapp-dispatch guards', () => {
  it('defaults to the 12-20 Cairo operating window', () => {
    const src = fs.readFileSync(DISPATCH, 'utf8');
    expect(src).toMatch(/WF_OUTREACH_ACTIVE_HOURS\s*\|\|\s*'12-20'/);
    expect(src).not.toMatch(/Outside operating hours \(10:00-20:00 Cairo\)/);
  });

  it('exits 0 with skippedHours when outside operating hours', async () => {
    telegramAlerts = [];
    queueRows = [];
    const run = await runDispatch({
      WF_OUTREACH_ACTIVE_HOURS: '0-0',
      FORCE_DISPATCH: '',
    });
    expect(run.code).toBe(0);
    expect(run.stdout).toMatch(/"skippedHours":true/);
    expect(telegramAlerts).toHaveLength(0);
  }, 30_000);

  it('exits 1 and alerts Telegram when all attempted sends fail (e.g. HTTP 403)', async () => {
    telegramAlerts = [];
    queueRows = [
      {
        id: 'fail-row-1',
        recipient_phone: '+201000001111',
        message_body: 'Test availability check',
        scheduled_for: null,
        attempts: 0,
        purpose: 'owner-check',
        metadata: {},
      },
    ];
    const run = await runDispatch({
      FORCE_DISPATCH: '1',
    });
    expect(run.code).toBe(1);
    expect(run.stdout).toMatch(/"sent":0/);
    expect(run.stdout).toMatch(/"failed":1/);
    expect(run.stdout).toMatch(/"alertSent":true/);
    expect(telegramAlerts).toHaveLength(1);
    expect(String(telegramAlerts[0].body.text)).toContain('[whatsapp-dispatch]');
    expect(String(telegramAlerts[0].body.text)).toContain('403');
  }, 30_000);
});
