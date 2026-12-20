import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { listRecords, insertRecord } from '@sierra-estates/db';
import { requireStaffOrServiceKey } from '@/lib/server/route-guard';
import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Listing rows read per request. Newest first, so this window is the newest. */
const LISTING_WINDOW = 25;
/** Trailing harvested lines shown in the queue. */
const HARVEST_TAIL = 30;
/** Trailing harvested lines read from the file before the tail is taken. */
const HARVEST_READ_LIMIT = 200;

export interface OwnerBotIntakeItem {
  id: string;
  code: string;
  compound: string;
  zone: string;
  propertyType: string;
  mode: 'sale' | 'rent';
  area: number;
  gardenArea: number;
  beds: number;
  baths: number;
  price: number;
  finishing: string;
  role: 'OWNER' | 'BROKER' | 'AGENT' | 'EMPLOYEE' | 'BOT';
  contactName: string;
  /** Empty string when the source row carries no number. Never a stand-in. */
  ownerPhone: string;
  /** True when the source row has no phone, so the screen can say so instead of blank space. */
  phoneMissing: boolean;
  brokerPhone?: string;
  employeeName?: string;
  rawText: string;
  status: 'owner_reply_yes' | 'bot_intake' | 'synced';
  createdAt: string;
  mapLink: string;
}

/**
 * Per-source state, returned alongside the rows so a caller can tell "this
 * source had nothing" apart from "this source could not be read on this host".
 * Without it an unreadable source is indistinguishable from an empty one.
 */
export interface OwnerIntakeSourceStatus {
  available: boolean;
  /** Machine-readable cause when `available` is false. */
  reason?: 'not_present_on_host' | 'read_failed' | 'db_read_failed';
  /** Human-readable cause when `available` is false. */
  detail?: string;
  /** Rows this source contributed to `items` when it was read. */
  count?: number;
}

export interface OwnerIntakeSources {
  database: OwnerIntakeSourceStatus;
  harvest: OwnerIntakeSourceStatus;
}

/**
 * Content-derived id. Math.random() ids changed on every load, so a harvested
 * row could not be referenced, linked or deduplicated across requests. The same
 * content now always yields the same id. Two genuinely identical lines share an
 * id on purpose: they are the same unit described twice.
 */
function contentId(prefix: string, parts: Array<unknown>): string {
  const digest = createHash('sha256')
    .update(parts.map((part) => String(part ?? '')).join('\u0000'))
    .digest('hex');
  return `${prefix}${digest.slice(0, 12)}`;
}

/** Newest first; rows with an unparseable timestamp sort last, ties break on id. */
function newestFirst(a: OwnerBotIntakeItem, b: OwnerBotIntakeItem): number {
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  const va = Number.isNaN(ta) ? Number.NEGATIVE_INFINITY : ta;
  const vb = Number.isNaN(tb) ? Number.NEGATIVE_INFINITY : tb;
  if (va !== vb) return vb - va;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function mapListingRow(r: Record<string, unknown>): OwnerBotIntakeItem | null {
  const sourceChannel = String(r.sourceChannel ?? r.source_channel ?? '');
  const syncSource = String(r.syncSource ?? r.sync_source ?? '');
  const isIntake =
    sourceChannel === 'easy-listing' ||
    sourceChannel === 'owner' ||
    sourceChannel === 'employee' ||
    sourceChannel === 'bot' ||
    syncSource.includes('easy-listing') ||
    String(r.source ?? '') === 'web-submission';
  if (!isIntake) return null;

  const compound = String(r.compound ?? r.cmp ?? '');
  const ownerType = String(r.ownerType ?? r.owner_type ?? 'Owner').toUpperCase();
  const agentName = String(r.agentName ?? r.agent_name ?? r.agent ?? '');
  const role: OwnerBotIntakeItem['role'] =
    sourceChannel === 'employee' || ownerType === 'EMPLOYEE'
      ? 'EMPLOYEE'
      : sourceChannel === 'broker' || ownerType === 'BROKER'
        ? 'BROKER'
        : sourceChannel === 'bot'
          ? 'BOT'
          : 'OWNER';

  const ownerPhone = String(r.ownerPhone ?? r.owner_phone ?? r.mobile ?? '').trim();
  const code = String(r.code ?? 'SE-UNIT');
  const createdAt = String(r.createdAt ?? r.created_at ?? new Date().toISOString());

  return {
    id: String(r.id ?? '') || contentId('db-', [code, compound, createdAt]),
    code,
    compound,
    zone: String(r.city ?? r.locationArea ?? ''),
    propertyType: String(r.propertyType ?? r.property_type ?? r.type ?? 'Unit'),
    mode: String(r.mode ?? r.dealType ?? 'sale').toLowerCase() === 'rent' ? 'rent' : 'sale',
    area: Number(r.areaSqm ?? r.area_sqm ?? r.area ?? 0),
    gardenArea: Number(r.gardenArea ?? r.garden_area ?? 0),
    beds: Number(r.bedrooms ?? r.beds ?? 0),
    baths: Number(r.bathrooms ?? r.baths ?? 0),
    price: Number(r.price ?? 0),
    finishing: String(r.finishingType ?? r.finishing ?? ''),
    role,
    contactName: String(r.ownerName ?? r.owner_name ?? r.brokerName ?? 'Direct Owner'),
    ownerPhone,
    phoneMissing: ownerPhone.length === 0,
    brokerPhone: String(r.brokerPhone ?? r.broker_phone ?? ''),
    employeeName: agentName || undefined,
    rawText: String(r.description ?? r.comment ?? `${compound} - ${r.code}`),
    status: sourceChannel === 'bot' ? 'owner_reply_yes' : 'synced',
    createdAt,
    mapLink: compound ? `https://maps.google.com/?q=${encodeURIComponent(compound + ' New Cairo')}` : '',
  };
}

/**
 * The harvest file lives on the operator PC (`apps/agents/whatsapp-multi-session/
 * whatsapp-auth/`), not in the deployed Worker bundle. When it is absent the
 * caller gets `available: false` instead of an empty list that reads as "no units".
 */
function readHarvestedUnits(): { items: OwnerBotIntakeItem[]; status: OwnerIntakeSourceStatus } {
  const candidatePaths = [
    path.resolve(process.cwd(), '../../apps/agents/whatsapp-multi-session/whatsapp-auth/harvested_units.jsonl'),
    path.resolve(process.cwd(), '../agents/whatsapp-multi-session/whatsapp-auth/harvested_units.jsonl'),
    path.resolve(process.cwd(), 'apps/agents/whatsapp-multi-session/whatsapp-auth/harvested_units.jsonl'),
  ];

  const targetFile = candidatePaths.find((candidate) => fs.existsSync(candidate));
  if (!targetFile) {
    return {
      items: [],
      status: {
        available: false,
        reason: 'not_present_on_host',
        detail:
          'harvested_units.jsonl was not found on this host. The harvest file exists only on the operator machine, so this queue cannot show harvested units here.',
      },
    };
  }

  let lines: string[];
  try {
    lines = fs
      .readFileSync(targetFile, 'utf-8')
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
  } catch (err) {
    return {
      items: [],
      status: { available: false, reason: 'read_failed', detail: messageOf(err) },
    };
  }

  const items: OwnerBotIntakeItem[] = [];
  for (const line of lines.slice(-HARVEST_READ_LIMIT).reverse().slice(0, HARVEST_TAIL)) {
    let item: Record<string, unknown>;
    try {
      item = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue; // A malformed line is skipped, not fatal to the rest of the file.
    }
    if (!item.rawText && !item.compound) continue;

    const phone = String(item.brokerPhone || item.ownerPhone || item.phone || '').trim();
    const role: OwnerBotIntakeItem['role'] = phone.length > 0 ? (item.brokerName ? 'BROKER' : 'OWNER') : 'BOT';
    const sourceId = String(item.id ?? '').trim();
    const id = contentId('hw-', [
      sourceId || [
        item.rawText,
        item.compound,
        item.zone,
        item.unitType,
        item.dealType,
        item.areaSqm,
        item.priceEgp,
        phone,
        item.brokerName,
        item.harvestedAt,
      ],
    ]);

    items.push({
      id,
      code: sourceId
        ? `WA-${sourceId.replace(/^hw_/, '').slice(0, 10).toUpperCase()}`
        : `WA-${id.replace(/^hw-/, '').slice(0, 8).toUpperCase()}`,
      compound: String(item.compound || ''),
      zone: String(item.zone || ''),
      propertyType: String(item.unitType || 'Unit'),
      mode: String(item.dealType || 'Sale').toLowerCase() === 'rent' ? 'rent' : 'sale',
      area: Number(item.areaSqm || 0),
      gardenArea: 0,
      beds: Number(item.bedrooms || 0),
      baths: 0,
      price: Number(item.priceEgp || 0),
      finishing: '',
      role,
      contactName: String(item.brokerName || (role === 'BROKER' ? 'WhatsApp Broker' : 'WhatsApp Owner')),
      ownerPhone: phone,
      phoneMissing: phone.length === 0,
      brokerPhone: role === 'BROKER' ? phone : undefined,
      rawText: String(item.rawText || `${item.compound || 'Unit'} - WhatsApp Ingest`),
      status: 'owner_reply_yes',
      createdAt: String(item.harvestedAt || new Date().toISOString()),
      mapLink: item.compound ? `https://maps.google.com/?q=${encodeURIComponent(String(item.compound) + ' New Cairo')}` : '',
    });
  }

  return { items, status: { available: true, count: items.length } };
}

export async function GET(req: Request) {
  try {
    const denied = await requireStaffOrServiceKey(req);
    if (denied) return denied;

    const items: OwnerBotIntakeItem[] = [];
    let database: OwnerIntakeSourceStatus;

    try {
      const rows = await listRecords<Record<string, unknown>>('listings', {
        orderBy: { column: 'created_at', ascending: false },
        limit: LISTING_WINDOW,
      });
      let dbCount = 0;
      for (const row of rows) {
        const mapped = mapListingRow(row);
        if (mapped) {
          items.push(mapped);
          dbCount += 1;
        }
      }
      database = { available: true, count: dbCount };
    } catch (err) {
      database = { available: false, reason: 'db_read_failed', detail: messageOf(err) };
    }

    const harvest = readHarvestedUnits();
    items.push(...harvest.items);

    // One queue, newest intake first. Every row here came from a source above.
    items.sort(newestFirst);

    return NextResponse.json({
      ok: true,
      count: items.length,
      items,
      order: 'createdAt descending (newest intake first), ties broken by id',
      sources: { database, harvest: harvest.status } satisfies OwnerIntakeSources,
    });
  } catch (err) {
    // A failure this far is not a queue state: say so and return no rows, rather
    // than a list that looks like real intakes.
    return NextResponse.json(
      { ok: false, count: 0, items: [], error: messageOf(err) },
      { status: 500 },
    );
  }
}

/** Crockford base32: no I, L, O or U, so a code survives being read out loud. */
const INTAKE_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** One generated code, two replacements. A collision costs an attempt, never an intake. */
const INTAKE_CODE_ATTEMPTS = 3;

/**
 * Intake code, `SE-BOT-XXX-XXX`: six Crockford base32 characters (30 random
 * bits) in two groups a person can read over the phone. It replaces the last
 * four digits of the clock, which repeated every ten seconds and collided on
 * `uq_owner_listing_intakes_code`.
 */
function generateIntakeCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += INTAKE_CODE_ALPHABET[bytes[i] & 31];
  }
  return `SE-BOT-${suffix.slice(0, 3)}-${suffix.slice(3)}`;
}

/** PostgREST reports a unique violation as "duplicate key value violates ...". */
function isDuplicateCodeError(err: unknown): boolean {
  return /duplicate key value|uq_owner_listing_intakes_code/i.test(messageOf(err));
}

export async function POST(request: Request) {
  const __auth = await verifyRequest(request as import('next/server').NextRequest);
  if (!__auth.authenticated) return unauthorizedResponse();
  try {

  const rateLimitResponse = await applyRateLimit(request, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;
    const body = await request.json().catch(() => ({}));
    const requestedCode = String(body.code ?? '').trim();
    let code = requestedCode || generateIntakeCode();
    const compound = String(body.compound || '');
    const phone = String(body.ownerPhone || body.phone || '');

    for (let attempt = 1; attempt <= INTAKE_CODE_ATTEMPTS; attempt += 1) {
      try {
        await insertRecord('owner_listing_intakes', {
          intakeCode: code,
          state: 'REVIEW_REQUIRED',
          source: body.source || 'whatsapp-bot-yes-reply',
          senderPhone: phone,
          listingCode: code,
          rawText: String(body.rawText || ''),
          extracted: {
            compound,
            area: Number(body.area || 0),
            price: Number(body.price || 0),
            bedrooms: Number(body.beds || 0),
            bathrooms: Number(body.baths || 0),
            unitType: String(body.propertyType || 'Unit'),
          },
        });
        return NextResponse.json({ ok: true, code });
      } catch (err) {
        const duplicate = isDuplicateCodeError(err);
        if (duplicate && requestedCode) {
          // The caller chose this code and it is taken. Say so; never swap in a
          // different code behind their back, because that code is what the
          // owner will read back.
          console.error(
            `[owner-intakes] insert rejected: reason=duplicate_code code=${code} phone=${phone}`,
          );
          return NextResponse.json({ ok: false, reason: 'duplicate_code' }, { status: 409 });
        }
        if (duplicate && attempt < INTAKE_CODE_ATTEMPTS) {
          const replacement = generateIntakeCode();
          console.error(
            `[owner-intakes] intake code collision, retrying: code=${code} next=${replacement} phone=${phone}`,
          );
          code = replacement;
          continue;
        }
        // The intake is not stored, so the caller must not be told it was. The
        // code and the sender phone are enough to trace it; the message body
        // never goes to a log.
        console.error(
          `[owner-intakes] insert failed: reason=insert_failed code=${code} phone=${phone} error=${messageOf(err)}`,
        );
        return NextResponse.json({ ok: false, reason: 'intake_not_recorded' }, { status: 503 });
      }
    }

    // Unreachable: the loop returns on its last attempt. Kept for the type checker.
    return NextResponse.json({ ok: false, reason: 'intake_not_recorded' }, { status: 503 });
  } catch (err) {
    // Nothing about the failure goes to the caller; it goes to the log.
    console.error(`[owner-intakes] request failed: ${messageOf(err)}`);
    return NextResponse.json({ ok: false, reason: 'intake_failed' }, { status: 500 });
  }
}
