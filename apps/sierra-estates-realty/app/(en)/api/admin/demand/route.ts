/**
 * GET /api/admin/demand  (staff — ADMIN_CONSOLE_ROLES)
 *
 * The eight blocks behind the /admin overview, computed from rows only. Each
 * block ships its numerator, its denominator and the window it was measured
 * over, so the dashboard can print a state ("8 of 500 leads carry a target
 * compound and a budget") instead of a bare number that reads as a failure.
 *
 * Anti-fabrication contract (Master Rule 5): a block with no data returns zero
 * over its real denominator, never a seeded or plausible-looking figure. Every
 * read is fail-soft — a missing table or a pending migration degrades that one
 * block to zero instead of taking the page down.
 *
 * Blocks
 *   1 top-units          units by booked viewings plus matched requests, with availability
 *   2 client-split       leads by canonical CRM pipeline stage (a snapshot, not a cohort)
 *   3 ready-matches      leads carrying both a target compound and a budget, and how many of
 *                        those have an available unit inside that compound at or under budget
 *   4 owner-hot          listings flagged HOT by the owner side
 *   5 stage-reach        how far leads got through the pipeline, plus deals per stage
 *   6 freshness          inventory freshness and verification coverage
 *   7 verified-compounds verified share per compound (top compounds by inventory)
 *   8 pending-backlog    listings waiting on verification
 */
import { NextRequest, NextResponse } from 'next/server';
import { listAllRecords } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';
import { CRM_PIPELINE_STAGES } from '@/lib/crm-stages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Row = Record<string, unknown>;

function num(v: unknown): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : 0;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** Every matching row, paged: the block denominators below are shares of the
 *  whole book, so a capped first page would make each one a share of the page. */
function read<T extends Row>(table: string, select: string): Promise<T[]> {
  return listAllRecords<T>(table, { select, orderBy: { column: 'createdAt', ascending: false } }).catch((err) => {
    logger.warn('admin/demand: read failed', { table, error: String(err) });
    return [] as T[];
  });
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const [leads, listings, viewings, requests, deals] = await Promise.all([
    read('leads', 'id,pipelineStage,targetCompound,budgetMax,preferredBedrooms,archived,createdAt,status'),
    read('listings', 'id,code,seCode,compound,propertyType,status,publishStatus,verified,isHotDeal,freshnessScore,stale,price,bedrooms,dealType'),
    read('viewings', 'id,unitId,status,createdAt'),
    read('client_requests', 'id,status,matchedUnitCodes,compoundZone,propertyType,budgetEgp,createdAt'),
    read('deals', 'id,stage,dealValue'),
  ]);

  const liveLeads = leads.filter((l) => l.archived !== true);
  const listingById = new Map<string, Row>();
  for (const l of listings) listingById.set(String(l.id), l);

  /* 1 — top units: booked viewings plus matched requests, with availability */
  const demand = new Map<string, { viewings: number; matches: number }>();
  const bump = (unitId: string, key: 'viewings' | 'matches') => {
    const cur = demand.get(unitId) ?? { viewings: 0, matches: 0 };
    cur[key] += 1;
    demand.set(unitId, cur);
  };
  for (const v of viewings) {
    const unitId = text(v.unitId);
    if (unitId && text(v.status) !== 'cancelled') bump(unitId, 'viewings');
  }
  for (const r of requests) {
    const codes = r.matchedUnitCodes;
    if (Array.isArray(codes)) for (const c of codes) if (text(c)) bump(text(c), 'matches');
  }
  const topUnits = [...demand.entries()]
    .map(([unitId, d]) => {
      const listing = listingById.get(unitId);
      return {
        unitId,
        code: listing ? text(listing.seCode) || text(listing.code) || unitId : unitId,
        compound: listing ? text(listing.compound) : '',
        status: listing ? text(listing.status) : 'unknown',
        available: listing ? ['available', 'active'].includes(text(listing.status)) : false,
        viewings: d.viewings,
        matches: d.matches,
        total: d.viewings + d.matches,
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  /* 2 — client split: canonical pipeline stages, a snapshot of where leads sit */
  const stageCounts = new Map<string, number>();
  for (const l of liveLeads) {
    const stage = text(l.pipelineStage) || 'unset';
    stageCounts.set(stage, (stageCounts.get(stage) ?? 0) + 1);
  }
  const clientSplit = CRM_PIPELINE_STAGES.map((stage) => ({
    stage,
    count: stageCounts.get(stage) ?? 0,
    pct: liveLeads.length ? Math.round(((stageCounts.get(stage) ?? 0) / liveLeads.length) * 1000) / 10 : 0,
  }));
  const unsetLeads = stageCounts.get('unset') ?? 0;

  /* 3 — ready matches: leads with a target compound AND a budget, and whether a
     unit is actually available inside that compound at or under the budget. */
  const available = listings.filter((l) => ['available', 'active'].includes(text(l.status)));
  const leadsWithTargets = liveLeads.filter((l) => text(l.targetCompound) && num(l.budgetMax) > 0);
  let leadsWithMatch = 0;
  for (const lead of leadsWithTargets) {
    const compound = text(lead.targetCompound).toLowerCase();
    const budget = num(lead.budgetMax);
    const beds = num(lead.preferredBedrooms);
    const hit = available.some((unit) => {
      if (!text(unit.compound).toLowerCase().includes(compound)) return false;
      if (budget > 0 && num(unit.price) > budget) return false;
      if (beds > 0 && num(unit.bedrooms) !== beds) return false;
      return true;
    });
    if (hit) leadsWithMatch += 1;
  }

  /* 4 — owner HOT */
  const hotListings = listings.filter((l) => l.isHotDeal === true);

  /* 5 — stage reach */
  const reached = (stages: readonly string[]) =>
    liveLeads.filter((l) => stages.includes(text(l.pipelineStage))).length;
  const atOrPastViewing = reached(['viewing', 'negotiate', 'reserve', 'contract', 'handover', 'closed-won']);
  const atOrPastReserve = reached(['reserve', 'contract', 'handover', 'closed-won']);
  const closedWon = reached(['closed-won']);
  const dealsByStage = new Map<string, { count: number; value: number }>();
  for (const d of deals) {
    const stage = text(d.stage) || 'unset';
    const cur = dealsByStage.get(stage) ?? { count: 0, value: 0 };
    cur.count += 1;
    cur.value += num(d.dealValue);
    dealsByStage.set(stage, cur);
  }

  /* 6 — freshness and data quality */
  const scored = listings.filter((l) => l.freshnessScore !== null && l.freshnessScore !== undefined);
  const freshnessAvg = scored.length
    ? Math.round((scored.reduce((acc, l) => acc + num(l.freshnessScore), 0) / scored.length) * 10) / 10
    : 0;
  const freshOver90 = scored.filter((l) => num(l.freshnessScore) >= 90).length;
  const verifiedCount = listings.filter((l) => l.verified === true).length;
  const staleCount = listings.filter((l) => l.stale === true).length;

  /* 7 — verified coverage per compound (top compounds by inventory) */
  const byCompound = new Map<string, { total: number; verified: number }>();
  for (const l of listings) {
    const compound = text(l.compound);
    if (!compound) continue;
    const cur = byCompound.get(compound) ?? { total: 0, verified: 0 };
    cur.total += 1;
    if (l.verified === true) cur.verified += 1;
    byCompound.set(compound, cur);
  }
  const verifiedByCompound = [...byCompound.entries()]
    .map(([compound, c]) => ({
      compound,
      total: c.total,
      verified: c.verified,
      pct: Math.round((c.verified / c.total) * 1000) / 10,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  /* 8 — pending verification backlog */
  const pending = listings.filter(
    (l) => text(l.status) === 'pending_verification' || text(l.publishStatus).toLowerCase() === 'pending',
  );

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    window: {
      leads: { rows: liveLeads.length, of: leads.length },
      listings: { rows: listings.length },
      viewings: { rows: viewings.length },
      clientRequests: { rows: requests.length },
      deals: { rows: deals.length },
    },
    blocks: {
      topUnits: { rows: topUnits, denominator: viewings.length + requests.length },
      clientSplit: { rows: clientSplit, unset: unsetLeads, denominator: liveLeads.length },
      readyMatches: {
        leadsWithTargets: leadsWithTargets.length,
        leadsWithMatch,
        denominator: liveLeads.length,
      },
      ownerHot: { hot: hotListings.length, denominator: listings.length },
      stageReach: {
        total: liveLeads.length,
        atOrPastViewing,
        atOrPastReserve,
        closedWon,
        dealsByStage: [...dealsByStage.entries()].map(([stage, v]) => ({ stage, ...v })),
      },
      freshness: {
        averageScore: freshnessAvg,
        scoredRows: scored.length,
        freshOver90,
        verified: verifiedCount,
        stale: staleCount,
        denominator: listings.length,
      },
      verifiedByCompound,
      pendingBacklog: { pending: pending.length, denominator: listings.length },
    },
  });
}
