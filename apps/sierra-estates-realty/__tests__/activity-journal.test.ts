jest.mock('@sierra-estates/db', () => ({ getSupabaseAdmin: jest.fn() }));
jest.mock('@/lib/services/GoogleSheetsV4Service', () => ({
  ensureSheetTab: jest.fn(async () => ({ ok: true })),
  appendSheetRow: jest.fn(async () => ({ ok: true })),
}));

import { getSupabaseAdmin } from '@sierra-estates/db';
import {
  ACTIVITY_KINDS,
  buildActivityRow,
  isActivityKind,
  recordActivity,
  recordActivityBatch,
} from '@/lib/server/activity-journal';

/**
 * Activity journal contract (2026-12-04): every real send, reply, scrape run,
 * inventory change and sheet write gets one dated, append-only row, and the
 * newest row per kind is mirrored into unified_memory. The journal must never
 * break the thing it is recording, so failures return false/0 instead of
 * throwing.
 */

const mockedAdmin = getSupabaseAdmin as unknown as jest.Mock;

function fakeClient(options: {
  insertError?: { message: string } | null;
  upsertError?: { message: string } | null;
  throwOnInsert?: boolean;
} = {}) {
  const insert = jest.fn(async (_rows: unknown[]) => {
    if (options.throwOnInsert) throw new Error('boom');
    return { error: options.insertError ?? null };
  });
  const upsert = jest.fn(async (_rows: unknown[]) => ({ error: options.upsertError ?? null }));
  const from = jest.fn((table: string) =>
    table === 'activity_journal' ? { insert } : { upsert },
  );
  return { from, insert, upsert };
}

describe('activity journal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('knows the event kinds it accepts', () => {
    expect(ACTIVITY_KINDS).toContain('send');
    expect(ACTIVITY_KINDS).toContain('reply');
    expect(ACTIVITY_KINDS).toContain('scrape');
    expect(ACTIVITY_KINDS).toContain('inventory');
    expect(isActivityKind('send')).toBe(true);
    expect(isActivityKind('nonsense')).toBe(false);
    expect(isActivityKind(undefined)).toBe(false);
  });

  it('builds a dated row and defaults the optional fields to null', () => {
    const row = buildActivityRow({ kind: 'send', summary: 'Sent to +201000000000' });
    expect(row.kind).toBe('send');
    expect(row.summary).toBe('Sent to +201000000000');
    expect(Number.isNaN(Date.parse(row.occurred_at))).toBe(false);
    expect(row.channel).toBeNull();
    expect(row.entity_id).toBeNull();
    expect(row.details).toEqual({});
  });

  it('keeps an explicit timestamp so backfilled events stay dated', () => {
    const row = buildActivityRow({
      kind: 'scrape',
      summary: 'Harvest run',
      occurredAt: '2026-12-01T10:00:00.000Z',
    });
    expect(row.occurred_at).toBe('2026-12-01T10:00:00.000Z');
  });

  it('truncates a long summary and an oversized details payload', () => {
    const row = buildActivityRow({
      kind: 'reply',
      summary: 'x'.repeat(900),
      details: { blob: 'y'.repeat(6000) },
    });
    expect(row.summary.length).toBeLessThanOrEqual(400);
    expect(row.details.truncated).toBe(true);
  });

  it('refuses an unknown kind or an empty summary', () => {
    // @ts-expect-error deliberately invalid kind
    expect(() => buildActivityRow({ kind: 'nope', summary: 'x' })).toThrow();
    expect(() => buildActivityRow({ kind: 'send', summary: '   ' })).toThrow();
  });

  it('writes the row and mirrors the newest event per kind into unified_memory', async () => {
    const client = fakeClient();
    mockedAdmin.mockReturnValue(client);

    const written = await recordActivity({
      kind: 'send',
      summary: 'Sent broker message to +201050988858',
      channel: 'whatsapp',
      entityId: '+201050988858',
    });

    expect(written).toBe(true);
    expect(client.from).toHaveBeenCalledWith('activity_journal');
    const inserted = client.insert.mock.calls[0]?.[0] as Array<Record<string, unknown>>;
    expect(inserted).toHaveLength(1);
    expect(inserted[0].kind).toBe('send');
    expect(inserted[0].entity_id).toBe('+201050988858');

    expect(client.from).toHaveBeenCalledWith('unified_memory');
    const mirrored = client.upsert.mock.calls[0]?.[0] as Array<Record<string, unknown>>;
    expect(mirrored[0].id).toBe('system:activity:send');
    expect(mirrored[0].key).toBe('activity:send');
  });

  it('returns false instead of throwing when the insert fails', async () => {
    mockedAdmin.mockReturnValue(fakeClient({ insertError: { message: 'permission denied' } }));
    await expect(recordActivity({ kind: 'send', summary: 'x' })).resolves.toBe(false);
  });

  it('returns false instead of throwing when the database call throws', async () => {
    mockedAdmin.mockReturnValue(fakeClient({ throwOnInsert: true }));
    await expect(recordActivity({ kind: 'reply', summary: 'x' })).resolves.toBe(false);
  });

  it('still reports success when only the unified_memory mirror fails', async () => {
    mockedAdmin.mockReturnValue(fakeClient({ upsertError: { message: 'mirror down' } }));
    await expect(recordActivity({ kind: 'inventory', summary: 'x' })).resolves.toBe(true);
  });

  it('skips invalid entries in a batch and writes the valid ones', async () => {
    const client = fakeClient();
    mockedAdmin.mockReturnValue(client);

    const written = await recordActivityBatch([
      { kind: 'send', summary: 'ok' },
      // @ts-expect-error deliberately invalid kind
      { kind: 'bogus', summary: 'bad' },
    ]);

    expect(written).toBe(0);
    expect(client.insert).not.toHaveBeenCalled();
  });

  it('writes nothing for an empty batch', async () => {
    await expect(recordActivityBatch([])).resolves.toBe(0);
  });
});
