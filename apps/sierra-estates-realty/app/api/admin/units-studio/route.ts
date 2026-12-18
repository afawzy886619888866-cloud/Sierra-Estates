/**
 * GET /api/admin/units-studio — the available-units studio.
 *
 * Owner instruction 2026-12-18, corrected the same night: the studio must count
 * the PUBLISHED set, the same set the site serves, not the raw listings table.
 *
 * TWO SETS, NEVER MIXED
 *   view=snapshot (default) — reads /api/inventory, the live published snapshot
 *     (publish-gated, owner contact stripped). Its own `segments` counts are
 *     returned verbatim, so the tab numbers are the site's numbers:
 *     total 14,779 = owners_rent 1,806 + owners_buy 648 + broker_rent 5,283 +
 *     broker_buy 3,711 + unknown 3,331. The response carries `source`,
 *     `generatedAt` and `complete` so the page can say which set it is counting
 *     and whether the read was complete.
 *   view=raw — the older split computed directly from public.listings
 *     (owner_type then source_channel). It is a DIFFERENT population and is
 *     returned only when explicitly asked for, under its own label.
 *
 * Rows are capped per tab and filtered in memory against the same segment rule,
 * so the table can never show a unit the count did not include.
 */

import { NextRequest, NextResponse } from 'next/server';
import { countRecords } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import type { InventoryResponse, InventoryUnit } from '@/lib/inventory/types';
import { logger } from '@/lib/logger';
import { readSnapshotJson } from '@/lib/server/inventory-snapshot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Party = 'owner' | 'broker' | 'unknown';

const OWNER_SEGMENTS = ['owners_rent', 'owners_buy'];
const BROKER_SEGMENTS = ['broker_rent', 'broker_buy'];

const OWNER_CHANNEL = 'Direct Owner';
const BROKER_CHANNELS = ['Broker Network', 'whatsapp_broker'];

function partyOfSegment(segment: unknown): Party {
  const s = String(segment ?? '');
  if (OWNER_SEGMENTS.includes(s)) return 'owner';
  if (BROKER_SEGMENTS.includes(s)) return 'broker';
  return 'unknown';
}

/** The raw-table rule (only used by view=raw). */
function partyOfRow(row: { ownerType?: string | null; sourceChannel?: string | null }): Party {
  const ownerType = String(row.ownerType ?? '').toLowerCase();
  const channel = String(row.sourceChannel ?? '');
  if (ownerType === 'owner') return 'owner';
  if (ownerType === 'broker') return 'broker';
  if (channel === OWNER_CHANNEL) return 'owner';
  if (BROKER_CHANNELS.includes(channel)) return 'broker';
  return 'unknown';
}

/**
 * Last resort, for an environment without the KV binding (local dev, preview).
 * Production reads the snapshot in-process through readSnapshotJson(); this
 * HTTP path is what returned 503 in production, because a Worker fetching its
 * own 13.1 MB inventory route re-pays the whole read and CPU bill the snapshot
 * was built to avoid. It stays only so a machine without the binding still has
 * a working page, and it is bounded by a timeout instead of hanging.
 */
async function readSnapshotFallback(req: NextRequest): Promise<InventoryResponse | null> {
  const origin = new URL(req.url).origin;
  const url = `${origin}/api/inventory?limit=1`;
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as InventoryResponse;
  } catch (err) {
    logger.error('[units-studio] inventory read failed', err);
    return null;
  }
}

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

function toUnit(u: InventoryUnit) {
  return {
    id: String(u.id ?? ''),
    reference: u.code ?? u.id ?? null,
    compound: u.compound ?? u.location ?? null,
    area: u.location ?? null,
    type: u.propertyType ?? u.type ?? null,
    bedrooms: u.beds ?? null,
    sqm: u.area ?? null,
    price: num(u.price),
    currency: u.priceCurrency ?? 'EGP',
    mode: u.mode ?? null,
    segment: u.segment ?? null,
    segmentLabel: u.segmentLabel ?? null,
    party: u.party ?? null,
    status: u.status ?? null,
  };
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const params = new URL(req.url).searchParams;
  const view = (params.get('view') ?? 'snapshot').toLowerCase() === 'raw' ? 'raw' : 'snapshot';
  const groupParam = (params.get('group') ?? 'owner').toLowerCase();
  const group: Party = groupParam === 'broker' || groupParam === 'unknown' ? (groupParam as Party) : 'owner';
  const q = (params.get('q') ?? '').trim().toLowerCase();
  const compound = (params.get('compound') ?? '').trim().toLowerCase();
  const limit = Math.min(Math.max(parseInt(params.get('limit') ?? '60', 10) || 60, 1), 200);

  if (view === 'raw') {
    return rawView(group, q, compound, limit);
  }

  // ── Published snapshot ────────────────────────────────────────────────────
  // Read the KV snapshot in-process and filter it here. One parse per isolate,
  // no HTTP hop, no 13.1 MB request against our own route.
  const snapshot = (await readSnapshotJson()) ?? (await readSnapshotFallback(req));

  if (!snapshot) {
    return NextResponse.json(
      {
        ok: false,
        view,
        error: 'snapshot_unavailable',
        detail: 'The published inventory snapshot did not answer. Nothing is shown rather than a partial list.',
      },
      { status: 503 },
    );
  }

  const units = (snapshot.units as InventoryUnit[])
    .filter((u) => partyOfSegment(u.segment) === group)
    .filter((u) => {
      if (compound && !String(u.compound ?? u.location ?? '').toLowerCase().includes(compound)) return false;
      if (!q) return true;
      return [u.code, u.id, u.compound, u.location, u.zone, u.propertyType, u.type, u.segmentLabel]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    })
    .slice(0, limit)
    .map(toUnit);

  const segments = (snapshot.segments ?? null) as unknown as InventoryResponse['segments'] | null;
  const counts = segments
    ? {
        total: segments.total,
        owner: (segments.owners_rent ?? 0) + (segments.owners_buy ?? 0),
        broker: (segments.broker_rent ?? 0) + (segments.broker_buy ?? 0),
        unknown: segments.unknown ?? 0,
      }
    : null;

  return NextResponse.json({
    ok: true,
    view,
    setLabel: 'published',
    source: snapshot.source,
    generatedAt: snapshot.generatedAt,
    complete: snapshot.complete !== false,
    counts,
    segments,
    shown: units.length,
    units,
    notAvailable: [
      'دي مجموعة الموقع المنشور (publish-gated) اللي العميل بيشوفها. الجدول الخام في public.listings رقم تاني خالص ومش بيتعرض هنا على إنه نفس الحاجة.',
      'segment=unknown معناها إن المصدر مش مسجّل كفاية في الصف، مش إن الوحدة مالهاش مالك.',
      'هوية المالك أو البروكر كشخص مش في البيندنج، فمفيش عدّ بالوسيط.',
    ],
  });
}

/** The older raw-table split. A different population, returned only on request. */
async function rawView(group: Party, q: string, compound: string, limit: number) {
  const unavailable: string[] = [];
  let total = 0;
  let ownerCount = 0;
  let brokerCount = 0;
  try {
    total = await countRecords('listings', []);
    const [otOwner, direct, otOwnerDirect, otBroker, brokerChannel, otBrokerChannel] = await Promise.all([
      countRecords('listings', [{ column: 'ownerType', op: 'eq', value: 'owner' }]),
      countRecords('listings', [{ column: 'sourceChannel', op: 'eq', value: OWNER_CHANNEL }]),
      countRecords('listings', [
        { column: 'ownerType', op: 'eq', value: 'owner' },
        { column: 'sourceChannel', op: 'eq', value: OWNER_CHANNEL },
      ]),
      countRecords('listings', [{ column: 'ownerType', op: 'eq', value: 'broker' }]),
      countRecords('listings', [{ column: 'sourceChannel', op: 'in', value: BROKER_CHANNELS }]),
      countRecords('listings', [
        { column: 'ownerType', op: 'eq', value: 'broker' },
        { column: 'sourceChannel', op: 'in', value: BROKER_CHANNELS },
      ]),
    ]);
    ownerCount = otOwner + direct - otOwnerDirect;
    brokerCount = otBroker + brokerChannel - otBrokerChannel;
  } catch (err) {
    unavailable.push('counts');
    logger.error('[units-studio] raw count failed', err);
  }
  const unknownCount = Math.max(0, total - ownerCount - brokerCount);

  return NextResponse.json({
    ok: true,
    view: 'raw',
    setLabel: 'raw_table',
    source: 'public.listings',
    generatedAt: new Date().toISOString(),
    complete: unavailable.length === 0,
    counts: { total, owner: ownerCount, broker: brokerCount, unknown: unknownCount },
    shown: 0,
    units: [],
    notAvailable: [
      'ده جدول public.listings الخام، وده رقم مختلف عن مجموعة الموقع المنشور. مش بيتعرض كصفوف هنا عن قصد، عشان محدش يخلط بين الرقمين.',
      ...(unavailable.length ? ['العدّ فشل دلوقتي.'] : []),
    ],
  });
}
