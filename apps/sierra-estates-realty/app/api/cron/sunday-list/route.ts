import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { logger } from '@/lib/logger';
import { createSheets, loadGoogleServiceAccount } from '@/lib/server/google-sheets-rest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TAKE = 50;

const PLACEHOLDERS = new Set([
  '01020030040', '01223456789', '01112345678', '01001234567', '01555515501',
]);

/** Egyptian mobile, normalised. Mirrors the gate's contact check. */
function usableMobile(raw: string | null | undefined): string | null {
  const d = String(raw ?? '').replace(/[^0-9]/g, '');
  const local =
    /^20[0-9]{10}$/.test(d) ? `0${d.slice(2)}`
    : /^1[0-2][0-9]{8}$/.test(d) ? `0${d}`
    : d;
  if (!/^01[0-2][0-9]{8}$/.test(local)) return null;
  if (PLACEHOLDERS.has(local)) return null;
  return local;
}

const money = (v: number | null, currency = 'EGP') =>
  typeof v === 'number' && v > 0 ? `${currency} ${Math.round(v).toLocaleString('en-US')}` : '';

const firstName = (name: string | null) => {
  const n = (name ?? '').trim();
  if (!n) return null;
  if (/^(direct owner|not recorded|master sheet direct drop|owner)$/i.test(n)) return null;
  if (/^[a-z-]+$/.test(n)) return null;
  return n.split(/\s+/)[0];
};

/**
 * One drafted message, in Arabic, about this contact's own unit.
 *
 * A draft, not a template to send: it is written to a sheet, it carries a
 * "not sent" marker in the text itself, and nothing in this route can deliver
 * it. Four bodies rotate so fifty rows do not read like a mail merge, and the
 * facts are the row's own.
 */
function buildDraft(row: {
  code: string; compound: string; deal: string; price: number | null;
  area: number | null; beds: number | null; name: string | null;
}, i: number): string {
  const who = firstName(row.name);
  const hello = who ? `مرحباً ${who} 👋` : 'مرحباً 👋';
  const facts = [
    row.area ? `${Math.round(row.area)} م²` : null,
    row.beds ? `${row.beds} غرف` : null,
    money(row.price),
  ].filter(Boolean).join(' · ');

  const bodies = row.deal === 'rent'
    ? [
        `الوحدة ${row.code} في ${row.compound} (${facts}) طلعت من أقوى الوحدات في قايمة المستأجرين بتاعتنا الأسبوع ده.`,
        `عندنا مستأجرين بيدوروا على ${row.compound}، ووحدتكم ${row.code} (${facts}) من أقرب اللي عندنا للي بيدوروا عليه.`,
        `وحدتكم ${row.code} في ${row.compound} (${facts}) داخلة في شورت ليست المستأجرين الأسبوع ده.`,
      ]
    : [
        `الوحدة ${row.code} في ${row.compound} (${facts}) طلعت من أقوى الوحدات في قايمة المشترين بتاعتنا الأسبوع ده.`,
        `المشترين اللي بيتابعوا ${row.compound} الأسبوع ده بيدوروا على وحدة زي ${row.code} (${facts})، وهي من أقرب اللي عندنا لطلبهم.`,
        `وحدتكم ${row.code} في ${row.compound} (${facts}) داخلة في قايمة المشترين الجادة الأسبوع ده.`,
      ];

  const ask = row.deal === 'rent'
    ? 'قبل ما نعرضها على حد: هل لسه فاضية بنفس الإيجار؟'
    : 'قبل ما نعرضها على حد: هل لسه متاحة بنفس السعر؟';

  const close = [
    'لو السعر أو التشطيب اتغير، قولّي وأنا أعدّل الملف قبل ما يتبعت أي حاجة.',
    'لو اتباعت، قولّي وأنا أشيلها من القايمة.',
    'سطر واحد رد يكفي، وأنا أخلّي الملف مطابق للواقع.',
  ][i % 3];

  return [`[مسودة — لم تُرسل]`, hello, `معاك Sierra Estates بخصوص وحدتكم.`, bodies[i % bodies.length], ask, close].join('\n');
}

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const sheetId = process.env.SUNDAY_LIST_SHEET_ID;
  if (!sheetId) {
    logger.error('[sunday-list] SUNDAY_LIST_SHEET_ID is not set');
    return NextResponse.json({ ok: false, error: 'SUNDAY_LIST_SHEET_ID is not set' }, { status: 503 });
  }

  const db = getSupabaseAdmin();

  const { data: scored, error: scoreErr } = await db
    .from('unit_scores')
    .select('listing_id, score, components')
    .not('score', 'is', null)
    .eq('components->price->>measured', 'true')
    .order('score', { ascending: false })
    .limit(2000);
  if (scoreErr) {
    logger.error('[sunday-list] unit_scores read failed:', scoreErr);
    return NextResponse.json({ ok: false, error: `unit_scores: ${scoreErr.message}` }, { status: 500 });
  }

  const ids = (scored ?? []).map((s: any) => String(s.listing_id));
  const { data: listings, error: listErr } = await db
    .from('listings')
    .select('id, code, compound, deal_type, price, area_sqm, bedrooms, finishing_type, owner_name, owner_phone, broker_name, broker_phone, publish_status, status')
    .in('id', ids);
  if (listErr) {
    logger.error('[sunday-list] listings read failed:', listErr);
    return NextResponse.json({ ok: false, error: `listings: ${listErr.message}` }, { status: 500 });
  }
  const byId = new Map((listings ?? []).map((l: any) => [String(l.id), l]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    logger.error(`[sunday-list] ${missing.length} scored units have no listing row`, missing.slice(0, 5));
    return NextResponse.json(
      { ok: false, error: `${missing.length} scored units have no listing row`, sample: missing.slice(0, 5) },
      { status: 500 },
    );
  }

  // Contactable and sanely priced, best score first.
  const ranked = (scored ?? [])
    .map((s: any) => {
      const l: any = byId.get(String(s.listing_id));
      const owner = usableMobile(l.owner_phone);
      const broker = owner ? null : usableMobile(l.broker_phone);
      return {
        s, l,
        phone: owner ?? broker,
        kind: owner ? 'owner' : broker ? 'broker' : null,
        name: owner ? l.owner_name : l.broker_name,
      };
    })
    .filter((r) => r.phone && Number(r.s.components?.price?.score ?? 0) > 0)
    .slice(0, TAKE);

  if (ranked.length === 0) {
    logger.error('[sunday-list] no unit is both contactable and sanely priced');
    return NextResponse.json({ ok: false, error: 'empty list: no contactable, sanely priced unit' }, { status: 500 });
  }

  const owners = ranked.filter((r) => r.kind === 'owner').length;
  const brokers = ranked.filter((r) => r.kind === 'broker').length;

  const contacts = [
    ['Rank', 'Code', 'Compound', 'Deal', 'Price (EGP)', 'Size (m2)', 'Beds', 'Score /100', 'Price component', 'Finishing', 'Contact name on file', 'Phone on file', 'Contact is', 'Contact check'],
    ...ranked.map((r, i) => [
      i + 1, r.l.code, r.l.compound, r.l.deal_type, r.l.price, r.l.area_sqm ?? '',
      r.l.bedrooms ?? '', r.s.score, Number(r.s.components?.price?.score ?? 0).toFixed(2),
      r.l.finishing_type ?? '', r.name ?? '', r.phone,
      r.kind === 'owner' ? 'owner' : 'broker',
      `usable ${r.kind} mobile, from the row`,
    ]),
  ];

  const drafts = [
    ['Rank', 'Code', 'Compound', 'Contact name', 'Phone', 'Contact is', 'Draft message (not sent)'],
    ...ranked.map((r, i) => [
      i + 1, r.l.code, r.l.compound, r.name ?? '', r.phone,
      r.kind === 'owner' ? 'owner' : 'broker',
      buildDraft({ code: r.l.code, compound: r.l.compound, deal: r.l.deal_type, price: r.l.price, area: r.l.area_sqm, beds: r.l.bedrooms, name: r.name }, i),
    ]),
  ];

  const readme = [
    ['Sierra Estates - Sunday list'],
    [''],
    ['Generated', new Date().toISOString()],
    ['Units on the list', String(ranked.length)],
    ['Pool', `${ids.length} units have a measurable price; ${ranked.length} of them are contactable and priced above zero`],
    ['Who the contacts are', `${owners} owner${owners === 1 ? '' : 's'} and ${brokers} broker${brokers === 1 ? '' : 's'}. These are the contacts recorded on the units, not a broker book: broker_listings holds 2,618 rows with no link to a listing and no sender phone, so it cannot supply them.`],
    ['Price shown', 'Every unit here has its price component measured and above zero: price/sqm between 0.5x and 1.2x its own compound benchmark, or rent against the compound rent median.'],
    ['Drafts', 'One drafted message per contact on the Drafts tab, in Arabic, marked [مسودة — لم تُرسل]. Nothing has been sent. The order to send is his, every week.'],
    ['Nothing sends', 'This route has no path that messages anyone.'],
  ];

  // The service account, not a bearer token: a Google OAuth access token lives
  // about an hour, and a weekly route that needs somebody to mint one at the
  // right minute is a route that fails on the one Sunday it matters. The Worker
  // already carries GOOGLE_SERVICE_ACCOUNT_KEY, and the client below mints and
  // caches its own token from it.
  const creds = loadGoogleServiceAccount({ tag: 'sunday-list' });
  if (!creds) {
    logger.error('[sunday-list] GOOGLE_SERVICE_ACCOUNT_KEY is not set, or is not a usable service-account key');
    return NextResponse.json(
      { ok: false, error: 'no Google service-account key: the sheet cannot be written' },
      { status: 503 },
    );
  }
  const sheets = createSheets(creds);

  for (const [tab, rows] of [['Contacts', contacts], ['Drafts — not sent', drafts], ['Read me', readme]] as const) {
    try {
      await sheets.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: `${tab}!A1`,
        valueInputOption: 'RAW',
        resource: { values: rows },
      });
    } catch (error) {
      // The sheet has to be shared with the service account's own address, or
      // Google answers 403 here. The error carries the tab and Google's reason,
      // so the fix is readable instead of a bare 500.
      const message = (error as Error).message.slice(0, 300);
      logger.error(`[sunday-list] sheet write failed on ${tab}:`, message);
      return NextResponse.json({ ok: false, error: `sheet write failed on ${tab}: ${message}` }, { status: 500 });
    }
  }

  logger.info(`[sunday-list] wrote ${ranked.length} units (${owners} owners, ${brokers} brokers) to ${sheetId}`);
  return NextResponse.json({
    ok: true,
    units: ranked.length,
    pool: ids.length,
    owners,
    brokers,
    drafts: ranked.length,
    sent: 0,
    sheet: sheetId,
  });
}
