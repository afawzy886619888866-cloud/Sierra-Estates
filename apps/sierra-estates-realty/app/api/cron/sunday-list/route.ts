import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { logger } from '@/lib/logger';
import { createSheets, loadGoogleServiceAccount } from '@/lib/server/google-sheets-rest';
import { sendTelegramNotification } from '@/lib/services/TelegramNotifier';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TAKE = 50;

/**
 * The sheet the list is written to. It is not a secret: it is a spreadsheet id,
 * and defaulting it here means the route works without a new repository secret.
 * SUNDAY_LIST_SHEET_ID still wins when it is set.
 */
const DEFAULT_SHEET_ID = '1JeHfxiXed9ZFEsN79Mk2ebBxmGD3-ukOEujOTHOvIVs';

/** Tab names. They are the tabs the sheet actually has. */
const TAB_BEST = 'Best 50';
const TAB_MESSAGES = 'Messages';
const TAB_README = 'Read me';

/** The sheet this route is allowed to write into. */
const EXPECTED_SHEET_TITLE = 'Sunday list';

const money = (v: number | null, currency = 'EGP') =>
  typeof v === 'number' && v > 0 ? `${currency} ${Math.round(v).toLocaleString('en-US')}` : '';

const firstName = (name: string | null) => {
  const n = (name ?? '').trim();
  if (!n) return null;
  if (/^[+~@#]/.test(n) || /^[0-9]/.test(n)) return null;
  if (/^(direct owner|owner|not recorded|master sheet direct drop)$/i.test(n)) return null;
  if (!/^[\w\u0600-\u06FF]/.test(n.split(/\s+/)[0])) return null;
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
function buildDraft(
  row: {
    code: string; compound: string; deal_type: string; price: number | null;
    area_sqm: number | null; bedrooms: number | null; contact_name: string | null;
  },
  i: number,
): string {
  const who = firstName(row.contact_name);
  const hello = who ? `مرحباً ${who} 👋` : 'مرحباً 👋';
  const rent = row.deal_type === 'rent';
  const facts = [
    row.area_sqm ? `${Math.round(row.area_sqm)} م²` : null,
    row.bedrooms ? `${row.bedrooms} غرف` : null,
    rent ? (row.price ? `${Math.round(row.price).toLocaleString('en-US')} جنيه شهرياً` : null) : money(row.price, 'جنيه'),
  ].filter(Boolean).join(' · ');

  const bodies = rent
    ? [
        `وحدتك ${row.code} في ${row.compound} (${facts}) داخلة في قايمة أقوى وحدات الإيجار عندنا الأسبوع ده.`,
        `عندنا مستأجرين بيدوروا على ${row.compound}، ووحدتك ${row.code} (${facts}) من أقرب اللي عندنا للي بيدوروا عليه.`,
        `وحدتك ${row.code} في ${row.compound} (${facts}) داخلة في شورت ليست المستأجرين الأسبوع ده.`,
      ]
    : [
        `وحدتك ${row.code} في ${row.compound} (${facts}) داخلة في قايمة أقوى وحدات البيع عندنا الأسبوع ده.`,
        `المشترين اللي بيتابعوا ${row.compound} الأسبوع ده بيدوروا على وحدة زي ${row.code} (${facts})، وهي من أقرب اللي عندنا لطلبهم.`,
        `وحدتك ${row.code} في ${row.compound} (${facts}) داخلة في قايمة المشترين الجادة الأسبوع ده.`,
      ];

  const ask = rent
    ? 'قبل ما نعرضها على مستأجر: هل لسه فاضية بنفس الإيجار؟'
    : 'قبل ما نعرضها على مستأجر أو مشتري: هل لسه متاحة بنفس السعر؟';

  const close = [
    'لو السعر أو التشطيب اتغير، قولّي وأنا أعدّل الملف قبل ما يتبعت أي حاجة.',
    'لو اتباعت، قولّي وأنا أشيلها من القايمة.',
    'سطر واحد رد يكفي، وأنا أخلّي الملف مطابق للواقع.',
  ][i % 3];

  return ['[مسودة — لم تُرسل]', hello, 'معاك Sierra Estates بخصوص وحدتك.', bodies[i % bodies.length], ask, close].join('\n');
}

/** The Cairo wall-clock hour, so the schedule can fire twice a year and still be 09:00 there. */
function cairoHour(now: Date): number {
  const hh = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false }).format(now);
  return Number(hh);
}

interface CandidateRow {
  rn: number;
  code: string;
  compound: string;
  deal_type: string;
  price: number | string | null;
  area_sqm: number | string | null;
  bedrooms: number | null;
  finishing_type: string | null;
  contact_name: string | null;
  phone: string;
  contact_kind: string;
  ratio: number | string;
  comp_n: number | string;
  bench: number | string;
  engine_score: number | string | null;
}

const num = (v: number | string | null): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  // 09:00 Africa/Cairo is 07:00 UTC in winter and 06:00 UTC in summer. The
  // workflow fires at both hours and this guard keeps only the right one, so
  // the list never lands an hour early or late across the DST switch.
  const force = req.nextUrl.searchParams.get('force') === '1';
  const hour = cairoHour(new Date());
  if (hour !== 9 && !force) {
    return NextResponse.json({ ok: true, skipped: `Cairo hour is ${hour}, not 09:00` });
  }

  const sheetId = process.env.SUNDAY_LIST_SHEET_ID || DEFAULT_SHEET_ID;
  const db = getSupabaseAdmin();

  const { data, error } = await db.rpc('sunday_list_candidates', { p_limit: TAKE });
  if (error) {
    logger.error('[sunday-list] sunday_list_candidates failed:', error);
    return NextResponse.json({ ok: false, error: `sunday_list_candidates: ${error.message}` }, { status: 500 });
  }

  const ranked = (data ?? []) as CandidateRow[];
  const shortfall = Math.max(0, TAKE - ranked.length);

  if (ranked.length === 0) {
    logger.error('[sunday-list] the rule produced no rows at all');
    await sendTelegramNotification(
      'Sunday list: <b>nothing to send this week</b>. The rule found no unit that is offerable, contactable and fairly priced against its own compound. Nothing was written to the sheet and nothing went to any broker.',
    ).catch(() => undefined);
    return NextResponse.json({ ok: false, error: 'empty list' }, { status: 500 });
  }

  const owners = ranked.filter((r) => r.contact_kind === 'owner').length;
  const brokers = ranked.length - owners;
  const rents = ranked.filter((r) => r.deal_type === 'rent').length;

  const best: (string | number)[][] = [
    ['Rank', 'Code', 'Compound', 'Deal', 'Price (EGP)', 'Size (m2)', 'Beds', 'Finishing',
      'Contact name on file', 'Phone on file', 'Contact is', 'Price vs compound median',
      'Draft message prepared', 'Engine score (if scored)'],
    ...ranked.map((r) => [
      r.rn, r.code, r.compound, r.deal_type, num(r.price) ?? '', num(r.area_sqm) ?? '',
      r.bedrooms ?? '', r.finishing_type ?? '', r.contact_name ?? '', r.phone,
      r.contact_kind, num(r.ratio) ?? '', 'yes', num(r.engine_score) ?? '',
    ]),
  ];

  const messages: (string | number)[][] = [
    ['Rank', 'Code', 'Compound', 'Deal', 'Price (EGP)', 'Contact name', 'Phone', 'Prepared message (NOT sent)'],
    ...ranked.map((r) => [
      r.rn, r.code, r.compound, r.deal_type, num(r.price) ?? '', r.contact_name ?? '', r.phone,
      buildDraft({
        code: r.code, compound: r.compound, deal_type: r.deal_type,
        price: num(r.price), area_sqm: num(r.area_sqm), bedrooms: r.bedrooms, contact_name: r.contact_name,
      }, r.rn),
    ]),
  ];

  const sheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
  const readme: (string | number)[][] = [
    ['Sierra Estates - Sunday list', ''],
    ['Run', `${new Date().toISOString()} (UTC), produced by the scheduled job`],
    ['', ''],
    ['The picking rule',
      'Every unit we can actually offer and contact: status active or available, publish_status PUBLISHABLE, a price above zero and an area, a compound with at least 10 comparable units of the same deal type, and a usable Egyptian mobile on the row (the broker number first, then the owner, then either through listing_contact_phone()). Each unit is priced against its own compound: rent against the compound median monthly rent, sale and resale against the compound median price per m2. Only units between 0.80x and 1.00x of that median are kept, so a rent recorded as 5 EGP or a sale at 3% of the median cannot enter. Ranked by that ratio, lowest first. One unit per phone number, so the rows are that many different people. Up to 25 sale and 25 rent, topped up from the other side.'],
    ['Rows this run', `${ranked.length} of ${TAKE}${shortfall > 0 ? ` - ${shortfall} short: the pool could not fill it, and the list was not padded` : ''}. ${rents} rent, ${ranked.length - rents} sale/resale. ${brokers} brokers, ${owners} owners.`],
    ['Drafts', 'One drafted message per row on the Messages tab, in Arabic, each about that row own unit, each marked as a draft. Nothing has been sent and nothing sends from here. The order to send is Ahmed.'],
    ['Nothing sends', 'This route has no path that messages anyone.'],
  ];

  const creds = loadGoogleServiceAccount({ tag: 'sunday-list' });
  if (!creds) {
    logger.error('[sunday-list] GOOGLE_SERVICE_ACCOUNT_KEY is not set, or is not a usable service-account key');
    return NextResponse.json(
      { ok: false, error: 'no Google service-account key: the sheet cannot be written' },
      { status: 503 },
    );
  }
  const sheets = createSheets(creds);

  // Create any tab this list needs and the sheet does not have yet. Writing to
  // a range on a missing tab is a 400, which is how the previous version would
  // have failed on the sheet it was pointed at.
  try {
    const meta = await sheets.spreadsheets.get({ spreadsheetId: sheetId });
    // The id can be moved, replaced or emptied. A sheet that is not this one
    // must stop the run, not receive a list in a new empty file.
    const title = ((meta.data as { properties?: { title?: string } }).properties?.title ?? '');
    if (!title.toLowerCase().includes(EXPECTED_SHEET_TITLE.toLowerCase())) {
      logger.error(`[sunday-list] ${sheetId} is "${title}", not the Sunday list: refusing to write`);
      return NextResponse.json(
        { ok: false, error: `the spreadsheet at ${sheetId} is "${title}", not the Sunday list; nothing was written` },
        { status: 500 },
      );
    }
    const have = new Set(((meta.data.sheets ?? []) as { properties?: { title?: string } }[])
      .map((s) => s.properties?.title ?? ''));
    const missing = [TAB_BEST, TAB_MESSAGES, TAB_README].filter((t) => !have.has(t));
    if (missing.length > 0) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        resource: { requests: missing.map((title) => ({ addSheet: { properties: { title } } })) },
      });
      logger.info(`[sunday-list] created tabs: ${missing.join(', ')}`);
    }
  } catch (error) {
    const message = (error as Error).message.slice(0, 300);
    logger.error('[sunday-list] could not read or extend the sheet:', message);
    return NextResponse.json({ ok: false, error: `sheet tabs: ${message}` }, { status: 500 });
  }

  for (const [tab, rows] of [[TAB_BEST, best], [TAB_MESSAGES, messages], [TAB_README, readme]] as const) {
    try {
      await sheets.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: `${tab}!A1`,
        valueInputOption: 'RAW',
        resource: { values: rows },
      });
    } catch (error) {
      const message = (error as Error).message.slice(0, 300);
      logger.error(`[sunday-list] sheet write failed on ${tab}:`, message);
      return NextResponse.json({ ok: false, error: `sheet write failed on ${tab}: ${message}` }, { status: 500 });
    }
  }

  // The promise is that he is told, not that a sheet quietly changed.
  const notice = [
    '<b>Sunday list is ready</b>',
    `${ranked.length} of ${TAKE} units${shortfall > 0 ? ` (${shortfall} short - the pool could not fill it, not padded)` : ''}: ${brokers} brokers, ${owners} owners, ${rents} rent and ${ranked.length - rents} sale.`,
    'A drafted message per unit is on the Messages tab, each about that unit.',
    'Nothing has been sent to anyone. The order to send is yours.',
    sheetUrl,
  ].join('\n');
  const telegram = await sendTelegramNotification(notice).catch((error: Error) => ({ ok: false, error: error.message }));
  if (!telegram?.ok) {
    logger.error('[sunday-list] the list was written but the notice did not go out:', telegram?.error);
  }

  logger.info(`[sunday-list] wrote ${ranked.length} units (${owners} owners, ${brokers} brokers) to ${sheetId}`);

  // A short list is not ok. It is written (better than nothing on a Sunday),
  // but it says so here and in the notice, so the run is visible as a shortfall
  // rather than a success.
  return NextResponse.json({
    ok: shortfall === 0,
    units: ranked.length,
    asked: TAKE,
    shortfall,
    owners,
    brokers,
    drafts: ranked.length,
    sent: 0,
    notified: telegram?.ok === true,
    sheet: sheetId,
    sheet_url: sheetUrl,
    ...(shortfall > 0 ? { error: `only ${ranked.length} of ${TAKE} units qualified` } : {}),
  }, { status: shortfall === 0 ? 200 : 500 });
}
