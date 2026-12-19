/**
 * ONE-OFF backfill: /api/admin/owner-outreach-backfill
 *
 * WHY THIS EXISTS. The classification for public.owner_outreach_status (who is
 * an owner, who is a broker, who replied, who is a wrong number, when they were
 * last contacted) lives in the sheet "16-11-2026" / Master_Inventory, not in the
 * table. The table carries only phone, source, compounds and unit_rows, which is
 * why the screen reads "1,453 unknown". The Supabase SQL editor cannot be used
 * to write it: its queries hang at "Running..." while the database itself serves
 * reads normally (measured 2026-12-18 17:17 EET, GET /api/admin/owner-outreach
 * answered 200 in 1.85 s). So the write goes through the app, which already
 * holds the service credential, over the REST layer that demonstrably works.
 *
 * This route is deliberately temporary. It is added, run once, and removed in a
 * follow-up commit the same evening. It writes ONLY the classification columns
 * and never touches phone, source, compounds or unit_rows.
 *
 * Steps, in the order they must be called:
 *   POST {step:"cleanup"}                 clears any stray probe contact_name
 *   POST {step:"probe", phone:"..."}      writes one row and returns it, so
 *                                         matching is proved before the batch
 *   POST {step:"batch", rows:[...]}       up to 200 rows per call
 *   POST {step:"verify"}                  counts straight from the table
 *
 * Admin session or admin API key required, the same guard as the rest of /admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listAllRecords, updateRecordsWhere } from '@sierra-estates/db';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TABLE = 'owner_outreach_status';

const RowSchema = z.object({
  phone: z.string().min(6).max(20),
  party: z.enum(['owner', 'broker', 'direct_chat']),
  name: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  feedback: z.string().nullable().optional(),
  state: z.enum(['never_contacted', 'no_reply', 'unknown', 'invalid_phone', 'replied']),
  replyLast: z.string().nullable().optional(),
});

const BodySchema = z.discriminatedUnion('step', [
  z.object({ step: z.literal('cleanup') }),
  z.object({ step: z.literal('probe'), phone: z.string().min(6).max(20) }),
  z.object({ step: z.literal('batch'), rows: z.array(RowSchema).max(200) }),
  z.object({ step: z.literal('verify') }),
]);

/** Last nine digits, the same key the sheet and the table agree on. */
const phone9 = (value: string): string => {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length > 10) digits = digits.slice(2);
  return digits.replace(/^0+/, '').slice(-9);
};

interface OutreachRow {
  phone?: string | null;
  party_type?: string | null;
  reply_state?: string | null;
  contact_name?: string | null;
  last_contact_date?: string | null;
  feedback_status?: string | null;
  reply_last_at?: string | null;
}

export async function POST(req: NextRequest) {
  // INERT BY DEFAULT (2026-12-19). This route was written as a one-off backfill
  // and its header says it is removed in a follow-up commit the same evening; it
  // merged without that follow-up. Until it is deleted, the flag keeps it from
  // being invocable at all: OWNER_OUTREACH_BACKFILL_ENABLED is set nowhere, so
  // every call answers 404, admin session or not. Set it to 'true' for the
  // single run it exists for, then unset it.
  if (process.env.OWNER_OUTREACH_BACKFILL_ENABLED !== 'true') {
    return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 });
  }

  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ ok: false, error: 'Authorized personnel only' }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'body must be JSON' }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'invalid payload', issues: parsed.error.issues.slice(0, 5) }, { status: 400 });
  }
  const body = parsed.data;

  try {
    if (body.step === 'cleanup') {
      // The probe attempted through the SQL editor may or may not have landed.
      // If it did, one row is carrying an invented contact name.
      const cleared = await updateRecordsWhere(TABLE, [{ column: 'contact_name', op: 'eq', value: 'test-probe' }], {
        contact_name: null,
      });
      return NextResponse.json({ ok: true, step: 'cleanup', cleared });
    }

    if (body.step === 'probe') {
      const key = phone9(body.phone);
      const before = await listAllRecords<OutreachRow>(TABLE, { select: '*', maxRows: 20000 });
      const match = before.find((row) => phone9(String(row.phone ?? '')) === key);
      if (!match) {
        return NextResponse.json({ ok: false, step: 'probe', error: `no row whose phone ends ${key}` }, { status: 404 });
      }
      await updateRecordsWhere(TABLE, [{ column: 'phone', op: 'eq', value: String(match.phone ?? '') }], {
        party_type: 'owner',
        contact_name: 'probe-ok',
        reply_state: 'never_contacted',
      });
      const after = await listAllRecords<OutreachRow>(TABLE, { select: '*', maxRows: 20000 });
      const written = after.find((row) => String(row.phone ?? '') === String(match.phone ?? ''));
      return NextResponse.json({ ok: true, step: 'probe', matchedPhone: match.phone, written });
    }

    if (body.step === 'batch') {
      // The table stores phones formatted (" +20 11 13777964"), so a LIKE on the
      // nine-digit key cannot match across the spaces. Resolve each key to the
      // exact stored value once, then update by equality - a miss is then a real
      // miss and is reported rather than silently written nowhere.
      const current = await listAllRecords<OutreachRow>(TABLE, { select: '*', maxRows: 20000 });
      const exact = new Map<string, string>();
      for (const row of current) {
        const stored = String(row.phone ?? '');
        const key = phone9(stored);
        if (key && !exact.has(key)) exact.set(key, stored);
      }
      let updated = 0;
      const misses: string[] = [];
      for (const row of body.rows) {
        const key = phone9(row.phone);
        const stored = exact.get(key);
        if (!stored) {
          misses.push(key);
          continue;
        }
        const n = await updateRecordsWhere(
          TABLE,
          [{ column: 'phone', op: 'eq', value: stored }],
          {
            party_type: row.party,
            contact_name: row.name ?? null,
            last_contact_date: row.date || null,
            feedback_status: row.feedback ?? null,
            reply_state: row.state,
            reply_last_at: row.replyLast || null,
            imported_at: new Date().toISOString(),
          },
        );
        if (n === 0) misses.push(key);
        updated += n;
      }
      return NextResponse.json({ ok: true, step: 'batch', requested: body.rows.length, updated, misses: misses.slice(0, 20), missCount: misses.length });
    }

    const rows = await listAllRecords<OutreachRow>(TABLE, { select: '*', maxRows: 20000 });
    const counts: Record<string, number> = {};
    const partyCounts: Record<string, number> = {};
    let dated = 0;
    let named = 0;
    for (const row of rows) {
      counts[String(row.reply_state ?? 'null')] = (counts[String(row.reply_state ?? 'null')] ?? 0) + 1;
      partyCounts[String(row.party_type ?? 'null')] = (partyCounts[String(row.party_type ?? 'null')] ?? 0) + 1;
      if (row.last_contact_date) dated += 1;
      if (row.contact_name) named += 1;
    }
    return NextResponse.json({ ok: true, step: 'verify', total: rows.length, counts, partyCounts, dated, named });
  } catch (err) {
    logger.error('[owner-outreach-backfill] failed', { error: err });
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
