/**
 * Workflow 10 (whatsapp-dispatch) — the seven-day queue expiry pass must
 * actually expire rows.
 *
 * The bug this pins: the pass wrote `status: 'cancelled'`, but the
 * whatsapp_queue CHECK constraint allows only
 *   pending | queued | processing | sending | sent | delivered | read |
 *   failed | skipped-quota | skipped-hours | expired
 * so Postgres rejected every PATCH with a 400, the pass logged
 * "queue expiry skipped" and moved on, and stale rows were never expired. On
 * 2026-12-16 the queue still held 5,521 rows older than seven days.
 *
 * The test runs the real script as a child process against a stub Supabase REST
 * endpoint that enforces the same CHECK constraint, so a status the database
 * would refuse fails here too — the bug cannot come back without failing this.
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

interface StubRow {
    id: string;
    status: string;
    created_at: string;
    error_message: string | null;
}

const DAY = 86_400_000;
const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();

let rows: StubRow[] = [];
let rejectedWrites: Array<{ status: unknown; reason: string }> = [];
let server: http.Server;
let baseUrl = '';

function applyPatch(url: URL, body: Record<string, unknown>): { status: number; payload: unknown } {
    const wanted = /status=in\.\(([^)]*)\)/.exec(url.searchParams.get('status') ?? '')
        ?? /in\.\(([^)]*)\)/.exec(url.search);
    const wantedStatuses = wanted ? wanted[1].split(',').map((s) => s.trim()) : null;
    const lt = /lt\.([^&]+)/.exec(url.search);
    const createdBefore = lt ? decodeURIComponent(lt[1]) : null;

    const nextStatus = String(body.status ?? '');
    if (!ALLOWED_STATUSES.has(nextStatus)) {
        rejectedWrites.push({
            status: body.status,
            reason: 'violates check constraint whatsapp_queue_status_check',
        });
        return {
            status: 400,
            payload: {
                code: '23514',
                message: 'new row for relation "whatsapp_queue" violates check constraint "whatsapp_queue_status_check"',
            },
        };
    }

    const matched = rows.filter((row) => {
        if (wantedStatuses && !wantedStatuses.includes(row.status)) return false;
        if (createdBefore && !(new Date(row.created_at).getTime() < new Date(createdBefore).getTime())) return false;
        return true;
    });
    for (const row of matched) {
        row.status = nextStatus;
        row.error_message = typeof body.error_message === 'string' ? body.error_message : row.error_message;
    }
    return { status: 200, payload: matched };
}

beforeAll(async () => {
    rows = [
        { id: 'old-pending', status: 'pending', created_at: iso(8 * DAY), error_message: null },
        { id: 'old-queued', status: 'queued', created_at: iso(30 * DAY), error_message: null },
        { id: 'fresh-pending', status: 'pending', created_at: iso(1 * DAY), error_message: null },
        { id: 'old-sent', status: 'sent', created_at: iso(40 * DAY), error_message: null },
    ];
    rejectedWrites = [];

    server = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        let raw = '';
        req.on('data', (chunk) => { raw += chunk; });
        req.on('end', () => {
            const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
            const result = applyPatch(url, body);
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
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [DISPATCH], {
            env: {
                ...process.env,
                SUPABASE_URL: baseUrl,
                SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
                // Never inside operating hours, so the script stops right after
                // the expiry pass and never touches the gateway.
                WF_OUTREACH_ACTIVE_HOURS: '0-0',
                WHATSAPP_QUEUE_EXPIRE_DAYS: '7',
                FORCE_DISPATCH: '',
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

describe('whatsapp-dispatch queue expiry', () => {
    it('moves a seven-day-old pending row out of pending instead of being rejected by the constraint', async () => {
        const run = await runDispatch();

        expect(run.code).toBe(0);
        // Nothing the database would have refused was ever written.
        expect(rejectedWrites).toEqual([]);

        const byId = (id: string) => rows.find((row) => row.id === id);
        expect(byId('old-pending')?.status).toBe('expired');
        expect(byId('old-pending')?.error_message).toBe('expired_older_than_7_days');
        expect(byId('old-queued')?.status).toBe('expired');

        // Fresh and already-sent rows are untouched.
        expect(byId('fresh-pending')?.status).toBe('pending');
        expect(byId('old-sent')?.status).toBe('sent');

        // The run reports what it actually expired, not an assumed count.
        expect(run.stdout).toMatch(/SUMMARY .*"expired":2/);
    }, 30_000);

    it('writes an allowed status on the expiry PATCH itself', async () => {
        const source = await import('node:fs').then((fs) => fs.readFileSync(DISPATCH, 'utf8'));
        // The expiry PATCH pairs the status with its expired_older_than marker.
        expect(source).toMatch(/status: 'expired',\s*\n\s*error_message: `expired_older_than_\$\{expireDays\}_days`/);
        expect(source).not.toMatch(/status: 'cancelled',\s*\n\s*error_message: `expired_older_than_/);
    });
});
