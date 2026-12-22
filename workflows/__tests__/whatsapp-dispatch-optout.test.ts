/**
 * Workflow 10 (whatsapp-dispatch) — an opted-out recipient must be marked and
 * must never be attempted again.
 *
 * The bug this pins: the opt-out branch wrote `status: 'cancelled'`, which the
 * whatsapp_queue CHECK constraint rejects (allowed: pending, queued, processing,
 * sending, sent, delivered, read, failed, skipped-quota, skipped-hours, expired).
 * The PATCH answered 400, the row stayed `queued`, and the drain selects
 * `status=in.(queued,pending)` — so an opted-out recipient was re-attempted on
 * every single pass, and each pass brought it one step closer to a real send.
 *
 * The test runs the real script as a child process against a stub Supabase REST
 * endpoint that enforces the same CHECK constraint, with one queued row whose
 * recipient is in the opt-out registry. The row must come out `failed` with
 * `recipient_opted_out`, and a second pass must not touch it at all.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import { spawn } from 'node:child_process';
import * as path from 'node:path';

const DISPATCH = path.join(__dirname, '..', '10-whatsapp-dispatch', 'dispatch.js');

/** Mirrors whatsapp_queue's status CHECK constraint. 'cancelled' is absent on purpose. */
const ALLOWED_STATUSES = new Set([
    'pending',
    'queued',
    'processing',
    'sending',
    'sent',
    'delivered',
    'read',
    'failed',
    'skipped-quota',
    'skipped-hours',
    'expired',
]);

const OPTED_OUT_PHONE = '+201000009999';
const OPTED_OUT_NORMALIZED = '201000009999';
const ROW_ID = 'opted-out-row';

interface StubRow {
    id: string;
    status: string;
    recipient_phone: string;
    message_body: string;
    error_message: string | null;
    created_at: string;
    attempts: number;
}

let rows: StubRow[] = [];
let rejectedWrites: Array<{ status: unknown; reason: string }> = [];
let writes: Array<{ id: string | null; body: Record<string, unknown> }> = [];
let candidateQueries = 0;
let server: http.Server;
let baseUrl = '';

function parseInList(search: string, column: string): string[] | null {
    const m = new RegExp(`${column}=in\\.\\(([^)]*)\\)`).exec(search);
    return m ? m[1].split(',').map((s) => s.trim()) : null;
}

function handleQueueGet(url: URL): { status: number; payload: unknown } {
    candidateQueries++;
    const statuses = parseInList(url.search, 'status');
    const candidates = rows.filter((row) => !statuses || statuses.includes(row.status));
    return { status: 200, payload: candidates };
}

function handleQueuePatch(url: URL, body: Record<string, unknown>): { status: number; payload: unknown } {
    const nextStatus = String(body.status ?? '');
    if (nextStatus && !ALLOWED_STATUSES.has(nextStatus)) {
        rejectedWrites.push({ status: body.status, reason: 'violates check constraint whatsapp_queue_status_check' });
        return {
            status: 400,
            payload: { code: '23514', message: 'violates check constraint "whatsapp_queue_status_check"' },
        };
    }

    const idMatch = /[?&]id=eq\.([^&]+)/.exec(url.search);
    const targetIds = idMatch ? [decodeURIComponent(idMatch[1])] : null;
    const statuses = parseInList(url.search, 'status');
    // The expiry pass filters by created_at=lt.<cutoff>; honour it so a fresh
    // row is not swept up by a filter the stub ignored.
    const ltMatch = /created_at=lt\.([^&]+)/.exec(url.search);
    const createdBefore = ltMatch ? new Date(decodeURIComponent(ltMatch[1])).getTime() : null;

    const matched = rows.filter((row) => {
        if (targetIds) return targetIds.includes(row.id);
        if (statuses && !statuses.includes(row.status)) return false;
        if (createdBefore !== null && !(new Date(row.created_at).getTime() < createdBefore)) return false;
        return true;
    });
    for (const row of matched) {
        writes.push({ id: row.id, body });
        if (typeof body.status === 'string') row.status = body.status;
        if (typeof body.error_message === 'string') row.error_message = body.error_message;
        if (typeof body.attempts === 'number') row.attempts = body.attempts;
    }
    return { status: 200, payload: matched };
}

beforeAll(async () => {
    rows = [{
        id: ROW_ID,
        status: 'queued',
        recipient_phone: OPTED_OUT_PHONE,
        message_body: 'photo request for a unit',
        error_message: null,
        created_at: new Date(Date.now() - 60_000).toISOString(),
        attempts: 0,
    }];
    rejectedWrites = [];
    writes = [];
    candidateQueries = 0;

    server = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        let raw = '';
        req.on('data', (chunk) => { raw += chunk; });
        req.on('end', () => {
            const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
            let result: { status: number; payload: unknown };
            if (url.pathname === '/rest/v1/suppressed_numbers') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify([]));
            } else if (url.pathname === '/rest/v1/opt_out') {
                result = { status: 200, payload: [{ phone_normalized: OPTED_OUT_NORMALIZED }] };
            } else if (url.pathname === '/rest/v1/whatsapp_queue' && req.method === 'PATCH') {
                result = handleQueuePatch(url, body);
            } else if (url.pathname === '/rest/v1/whatsapp_queue') {
                result = handleQueueGet(url);
            } else {
                result = { status: 404, payload: { message: 'not stubbed' } };
            }
            res.writeHead(result.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result.payload));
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

function runDispatch(): Promise<{ code: number | null; stdout: string; stderr: string }> {
    const cairoHour = Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'Africa/Cairo',
        hour: 'numeric',
        hour12: false,
    }).format(new Date()));

    return new Promise((resolve) => {
        const child = spawn(process.execPath, [DISPATCH], {
            env: {
                ...process.env,
                SUPABASE_URL: baseUrl,
                SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
                // Inside the window, so the run reaches the queue loop.
                // Forced as well: a window built from the current hour cannot
                // wrap past midnight ("23-0" is never inside), so this test
                // used to fail for the whole 23:00-23:59 Cairo hour.
                WF_OUTREACH_ACTIVE_HOURS: `${cairoHour}-${(cairoHour + 1) % 24}`,
                // A configured session id keeps the run from exiting early on an
                // empty gateway pool — the gateway itself is never contacted for
                // an opted-out row because the opt-out branch runs first.
                OPENWA_SESSION_ID: 'session-default',
                OPENWA_HOST: '127.0.0.1',
                OPENWA_PORT: '1',
                WHATSAPP_QUEUE_EXPIRE_DAYS: '365',
                // Bypass the hours gate outright, so this test never depends
                // on what time the clock says. The gate itself is unchanged.
                FORCE_DISPATCH: '1',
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

describe('whatsapp-dispatch opt-out handling', () => {
    it('marks an opted-out recipient failed with recipient_opted_out, and never attempts it again', async () => {
        const first = await runDispatch();
        expect(first.code).toBe(0);
        // Nothing the database would refuse was written.
        expect(rejectedWrites).toEqual([]);

        const row = () => rows.find((r) => r.id === ROW_ID);
        expect(row()?.status).toBe('failed');
        expect(row()?.error_message).toBe('recipient_opted_out');
        // The blocked row was never moved into a sending state.
        expect(writes.some((w) => w.body.status === 'sending')).toBe(false);
        expect(first.stdout).toMatch(/"skippedOptOut":1/);

        const writesAfterFirst = writes.length;
        const queriesAfterFirst = candidateQueries;

        const second = await runDispatch();
        expect(second.code).toBe(0);

        // The second pass still asks the queue, gets nothing sendable, and
        // leaves the row exactly as it was.
        expect(candidateQueries).toBeGreaterThan(queriesAfterFirst);
        expect(writes.length).toBe(writesAfterFirst);
        expect(row()?.status).toBe('failed');
        expect(row()?.error_message).toBe('recipient_opted_out');
        expect(second.stdout).toMatch(/"candidates":0/);
    }, 40_000);

    it('writes an allowed status on the opt-out PATCH itself', async () => {
        const source = await import('node:fs').then((fs) => fs.readFileSync(DISPATCH, 'utf8'));
        expect(source).toMatch(/status: 'failed',\s*\n\s*error_message: 'recipient_opted_out'/);
        expect(source).not.toMatch(/status: 'cancelled'/);
    });
});
