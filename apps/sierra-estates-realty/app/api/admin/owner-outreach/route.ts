/**
 * GET /api/admin/owner-outreach — who answered our outreach, and who never did.
 *
 * The question (owner, 2026-12-18 3:42pm): which owners and brokers replied to
 * our messages and which did not. The answer lives in one table another agent
 * filled: public.owner_outreach_status, one row per phone number, carrying the
 * party type, the compounds it was seen in, how many unit rows it covers, when
 * it was last contacted and what came back.
 *
 * READ ONLY. This route has a GET handler and nothing else: there is no POST,
 * PATCH or DELETE here, and no way to write through it. Nothing in this screen
 * messages an owner either — the WhatsApp gateway is down and no owner is
 * contacted without the owner's word.
 *
 * WHY IT READS THE WHOLE TABLE. 1,453 rows is small, and the counts have to
 * cover the whole table rather than the page on screen, or the header strip
 * would report the filter instead of the truth. One read, then count and slice
 * in memory. `maxRows` refuses to pretend a partial read is the whole table.
 *
 * HONEST DEGRADATION. If the table is not there yet, the route answers 200 with
 * `available: false` and no numbers, so the page can say the data is missing
 * rather than print a confident zero.
 */

import { existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { listAllRecords } from '@sierra-estates/db';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { normalizeEgyptianPhone } from '@/lib/utils/phone';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TABLE = 'owner_outreach_status';
const MAX_ROWS = 20_000;

/**
 * CACHE (2026-12-18). Reading the whole table costs three PostgREST pages —
 * 1,000 rows, 1,000 rows, then the empty page past the end — about 285 kB a
 * walk, and the console asked for it roughly twice a minute. Measured on the
 * API gateway, that walk was the largest single line on the egress meter:
 * 15 of 50 requests in a 2m38s window, about 32 MB of a measured 43 MB an
 * hour. Outreach status only moves when a message is sent or a reply lands,
 * so five minutes is the right window. Counts and the page come from the same
 * cached read, so the header strip and the table can never disagree.
 *
 * The read is bounded and fail-soft exactly as before; only its frequency
 * changes. The browser still gets `cache-control: no-store`, so a reload never
 * shows a stale tab from its own cache; what it may show is a read up to five
 * minutes old, which is the point.
 */
const OUTREACH_TTL_MS = 5 * 60 * 1000;
let outreachCache: { at: number; rows: OutreachRow[] } | null = null;
let outreachInFlight: Promise<OutreachRow[]> | null = null;

/** Only the columns the screen renders. `select=*` also carried the table's
 *  wider columns, which this route never reads.
 *
 *  `phone_key` is deliberately absent, and that is a data fix, not only a
 *  payload one. The column exists, but it is mangled on nearly every row: of
 *  500 rows read on 2026-12-18, 499 carried a `phone_key` that is the `phone`
 *  value with its first digit dropped ("1500907979" -> "500907979",
 *  "1120009935" -> "120009935"), and one matched. Left out of the select,
 *  `phoneKey` falls back to `phone` in toRow, which is the fuller of the two.
 *  It also means a select naming a column that does not exist cannot take the
 *  whole read down, which is the failure mode an explicit column list
 *  introduces and `select=*` never had. */
const OUTREACH_COLUMNS = [
  'phone',
  'party_type',
  'contact_name',
  'compounds',
  'unit_rows',
  'last_contact_date',
  'feedback_status',
  'reply_state',
  'reply_last_at',
  'source',
  'imported_at',
].join(',');

async function readOutreachTable(): Promise<OutreachRow[]> {
  if (outreachCache && Date.now() - outreachCache.at < OUTREACH_TTL_MS) {
    return outreachCache.rows;
  }
  if (!outreachInFlight) {
    outreachInFlight = listAllRecords<OutreachRow>(TABLE, {
      select: OUTREACH_COLUMNS,
      maxRows: MAX_ROWS,
    })
      .then((rows) => {
        outreachCache = { at: Date.now(), rows };
        return rows;
      })
      .finally(() => {
        outreachInFlight = null;
      });
  }
  return outreachInFlight;
}

/** Drop the cached read. For tests, which call GET several times in one
 *  process against different fixtures; production never needs it. */
export function resetOwnerOutreachCache(): void {
  outreachCache = null;
  outreachInFlight = null;
}

// 'not_recorded' is the honest name for a row with no classification: the
// field was never filled, which is not the same as somebody looking and being
// unable to tell.
const REPLY_STATES = ['never_contacted', 'no_reply', 'not_recorded', 'invalid_phone', 'replied'] as const;
type ReplyState = (typeof REPLY_STATES)[number];

const PARTY_TYPES = ['owner', 'broker', 'direct_chat'] as const;
type PartyType = (typeof PARTY_TYPES)[number];

/**
 * The row as `listAllRecords` hands it over: camelCase, not snake_case.
 *
 * `packages/db/lib/records.ts` converts every column name at that boundary
 * (`toRecord`), so a table read through it yields `partyType`, `replyState`,
 * `lastContactDate` and so on. This interface used to be declared in snake_case
 * with a `T` that asserts rather than checks, so every multi-word field read as
 * undefined and the screen showed 1,453 unclassified rows while the table held
 * the classification. Single-word columns (`phone`, `compounds`, `source`) came
 * through untouched, which is what made the failure look like a column grant.
 */
interface OutreachRow {
  phone?: string | null;
  phoneKey?: string | null;
  partyType?: string | null;
  contactName?: string | null;
  compounds?: string[] | null;
  unitRows?: number | string | null;
  lastContactDate?: string | null;
  feedbackStatus?: string | null;
  replyState?: string | null;
  replyLastAt?: string | null;
  source?: string | null;
  importedAt?: string | null;
}

export interface OwnerOutreachRow {
  phone: string;
  phoneKey: string;
  partyType: string;
  contactName: string | null;
  compounds: string[];
  unitRows: number;
  lastContactDate: string | null;
  feedbackStatus: string | null;
  replyState: ReplyState;
  /** The value exactly as stored, so a state this screen has no word for is
   *  shown as itself rather than renamed "not recorded". */
  replyStateRaw: string;
  replyLastAt: string | null;
  source: string | null;
  importedAt: string | null;
}

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const asState = (value: unknown): ReplyState =>
  (REPLY_STATES as readonly string[]).includes(String(value)) ? (String(value) as ReplyState) : 'not_recorded';

const asParty = (value: unknown): PartyType => {
  const raw = String(value ?? '').toLowerCase();
  return (PARTY_TYPES as readonly string[]).includes(raw) ? (raw as PartyType) : 'owner';
};

/** The canonical Egyptian mobile normaliser, applied once here so every
 *  surface downstream (the WhatsApp link, the export, a future write) works from
 *  the same key. `null` means it is not an Egyptian mobile at all, and no link
 *  built from it can work.
 *
 *  The key is built from `phone`, never from `phone_key`: phone_key is not a
 *  key, it is the phone with its first digit cut off (1500907979 became
 *  500907979), and 499 of 500 rows differ from the phone they belong to. The
 *  phone values are the national number without the leading zero, which the
 *  normaliser restores. */
function normalisePhone(raw: unknown): string | null {
  return normalizeEgyptianPhone(String(raw ?? ''));
}

function toRow(raw: OutreachRow): OwnerOutreachRow {
  const rawPhone = String(raw.phone ?? '');
  return {
    phone: rawPhone,
    phoneKey: normalisePhone(rawPhone) ?? rawPhone,
    partyType: String(raw.partyType ?? ''),
    contactName: raw.contactName ?? null,
    compounds: Array.isArray(raw.compounds) ? raw.compounds.filter(Boolean) : [],
    unitRows: num(raw.unitRows),
    lastContactDate: raw.lastContactDate ?? null,
    feedbackStatus: raw.feedbackStatus ?? null,
    replyState: asState(raw.replyState),
    replyStateRaw: String(raw.replyState ?? ''),
    replyLastAt: raw.replyLastAt ?? null,
    source: raw.source ?? null,
    importedAt: raw.importedAt ?? null,
  };
}

const emptyCounts = (): Record<ReplyState, number> => ({
  never_contacted: 0,
  no_reply: 0,
  not_recorded: 0,
  invalid_phone: 0,
  replied: 0,
});

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const params = new URL(req.url).searchParams;
  const partyParam = (params.get('party') ?? 'all').toLowerCase();
  const party = (PARTY_TYPES as readonly string[]).includes(partyParam) ? (partyParam as PartyType) : 'all';
  const stateParam = (params.get('state') ?? 'all').toLowerCase();
  const state = stateParam === 'all' || (REPLY_STATES as readonly string[]).includes(stateParam) ? stateParam : 'all';
  const q = (params.get('q') ?? '').trim().toLowerCase();
  const wantsExport = params.get('export') === '1';
  const limit = wantsExport
    ? 5000
    : Math.min(Math.max(parseInt(params.get('limit') ?? '100', 10) || 100, 1), 500);
  const offset = Math.max(parseInt(params.get('offset') ?? '0', 10) || 0, 0);

  let raw: OutreachRow[];
  let previewTotals: { total?: number; counts?: Record<string, number>; party?: Record<string, number> } | null = null;
  // A machine without database credentials can still render the screen against
  // a file, the same way the working grid does. Never reachable in production,
  // and every response from it says so.
  const previewFile = process.env.OWNER_OUTREACH_PREVIEW_FILE;
  const preview = process.env.OWNER_OUTREACH_PREVIEW === '1' && process.env.NODE_ENV !== 'production';
  try {
    if (preview && previewFile) {
      // 2026-12-20: probe first. A file that is not on this host is a state to
      // report, not an exception to swallow (RULES.md R7).
      if (!existsSync(path.resolve(previewFile))) {
        throw new Error(`OWNER_OUTREACH_PREVIEW_FILE is set but does not exist on this host: ${previewFile}`);
      }
      const parsed = JSON.parse(await fs.readFile(path.resolve(previewFile), 'utf8'));
      raw = Array.isArray(parsed) ? parsed : Array.isArray(parsed.rows) ? parsed.rows : [];
      // A sample of rows is not the table: the strip's totals come from the
      // file when it carries them, so a preview cannot print a sample count as
      // if it were the whole population.
      previewTotals = parsed && !Array.isArray(parsed) ? parsed : null;
    } else {
      raw = await readOutreachTable();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const missing = /does not exist|schema cache|42P01|relation/i.test(message);
    logger.error('[owner-outreach] read failed', err);
    return NextResponse.json(
      {
        ok: true,
        available: false,
        table: TABLE,
        generatedAt: new Date().toISOString(),
        reason: missing
          ? 'public.owner_outreach_status is not on this database yet'
          : 'the table could not be read',
        detail: message,
        counts: null,
        rows: [],
        filtered: 0,
        limit,
        offset,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  }

  const rows = raw.map(toRow);

  // Counts over the whole table, never over the page.
  const counts = emptyCounts();
  const partyCounts: Record<PartyType, number> = { owner: 0, broker: 0, direct_chat: 0 };
  // How the stored keys survive normalisation: `fixed` was dirty in the sheet
  // and is a working E.164 now; `unusable` is not an Egyptian mobile at all, so
  // no WhatsApp link can be built from it.
  const phoneQuality = { total: 0, clean: 0, fixed: 0, unusable: 0 };
  for (const row of rows) {
    counts[row.replyState] += 1;
    const p = asParty(row.partyType);
    partyCounts[p] += 1;
    phoneQuality.total += 1;
    const rawKey = String(row.phone ?? '');
    const normalized = normalisePhone(rawKey);
    if (!normalized) phoneQuality.unusable += 1;
    else if (normalized === rawKey.trim()) phoneQuality.clean += 1;
    else phoneQuality.fixed += 1;
  }
  if (previewTotals?.counts) {
    for (const key of REPLY_STATES) {
      const value = Number(previewTotals.counts[key]);
      if (Number.isFinite(value)) counts[key] = value;
    }
    for (const key of PARTY_TYPES) {
      const value = Number(previewTotals.party?.[key]);
      if (Number.isFinite(value)) partyCounts[key] = value;
    }
  }
  const totalRows = previewTotals?.total ?? rows.length;

  const filtered = rows
    .filter((row) => (party === 'all' ? true : asParty(row.partyType) === party))
    .filter((row) => (state === 'all' ? true : row.replyState === state))
    .filter((row) => {
      if (!q) return true;
      return [row.phone, row.contactName, row.compounds.join(' '), row.feedbackStatus]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    })
    // The follow-up queue is worked from the top: the numbers covering the most
    // unit rows first, then whoever was contacted longest ago.
    .sort((a, b) => {
      if (b.unitRows !== a.unitRows) return b.unitRows - a.unitRows;
      const aDate = a.lastContactDate ?? '';
      const bDate = b.lastContactDate ?? '';
      if (aDate === bDate) return a.phone.localeCompare(b.phone);
      if (!aDate) return -1;
      if (!bDate) return 1;
      return aDate < bDate ? -1 : 1;
    });

  return NextResponse.json(
    {
      ok: true,
      available: true,
      table: TABLE,
      store: preview ? 'preview' : 'database',
      generatedAt: new Date().toISOString(),
      total: totalRows,
      filtered: filtered.length,
      counts,
      partyCounts,
      phoneQuality,
      rows: wantsExport ? filtered.slice(0, limit) : filtered.slice(offset, offset + limit),
      limit,
      offset,
      /**
       * What the numbers can and cannot say. The screen prints this; it is not
       * a footnote to be dropped.
       */
      coverage: {
        repliesRecordedFrom: '2026-12-18',
        note:
          'الردود مش متسجلة قبل ١٨ ديسمبر، والردود المعروفة كلها من الشات المباشر. ' +
          'يعني "لسه ما اتواصلناش" هنا معناها إن مفيش رد متسجل، مش إن محدش رد فعلاً.',
        repliesKnown: counts.replied,
      },
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
