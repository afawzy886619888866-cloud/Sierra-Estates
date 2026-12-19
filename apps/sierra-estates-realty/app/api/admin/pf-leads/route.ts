/**
 * /api/admin/pf-leads — the Property Finder lead book behind /admin/pf-leads.
 *
 * The question this answers (owner, 2026-12-18 11:32am): the PF leads arrive
 * and the webhook sends its Gmail notification, but nothing records whether a
 * person contacted the lead and no screen reads it. This route reads the two
 * views migration 074 adds, which do that work in the database over the whole
 * table — never by paging rows into the app, which is how the admin ended up
 * with three different totals for the same thing (migration 071).
 *
 * GET  — the numbers, the leads still waiting for a person, and the ones
 *        already contacted. Newest first inside each list.
 * POST — record a contact against one lead (see ./[id]/contact/route.ts).
 *
 * Auth: verifyAdminRequest, the same guard as every other /api/admin/* route.
 * A partner session is not admitted here: the PF book is the whole company's
 * demand, not one portfolio's.
 *
 * HONEST DEGRADATION. If the views are not there yet (the migration has not
 * been applied to this database), the route does not invent numbers: it reads
 * the leads table directly, returns `tracking: 'not_recorded'` and nulls for
 * every contact figure, so the page can say "this is not recorded yet" instead
 * of printing a confident zero.
 */

import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** How many rows each list carries. Enough to work the book on a phone. */
const LIST_LIMIT = 300;
/** Listing references resolved per response, for the "which unit" column. */
const LISTING_LOOKUP_LIMIT = 200;

interface NumbersRow {
  total?: number | null;
  contacted?: number | null;
  notContacted?: number | null;
  autoOnly?: number | null;
  untouched?: number | null;
  replied?: number | null;
  arrivedToday?: number | null;
  arrived7d?: number | null;
  unassigned?: number | null;
  testRows?: number | null;
  lastArrival?: string | null;
  lastContactedAt?: string | null;
  generatedAt?: string | null;
}

interface PfLeadRow {
  id: string;
  fullName?: string | null;
  phone?: string | null;
  email?: string | null;
  source?: string | null;
  status?: string | null;
  stage?: string | null;
  pfLeadId?: string | null;
  summaryNotes?: string | null;
  interest?: string | null;
  zone?: string | null;
  targetCompound?: string | null;
  mode?: string | null;
  leadType?: string | null;
  budgetMin?: number | string | null;
  budgetMax?: number | string | null;
  budgetCurrency?: string | null;
  assignedName?: string | null;
  assignedEmail?: string | null;
  assignedAgentId?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  contactedAt?: string | null;
  contactedByName?: string | null;
  contactChannel?: string | null;
  contactNote?: string | null;
  autoMessageAt?: string | null;
  autoMessageCount?: number | null;
  inboundMessageCount?: number | null;
  lastOutboundMessageAt?: string | null;
  isContacted?: boolean | null;
  isTest?: boolean | null;
}

interface ListingRow {
  id: string;
  title?: string | null;
  compound?: string | null;
  zone?: string | null;
  price?: number | string | null;
  priceCurrency?: string | null;
  bedrooms?: number | null;
  areaSqm?: number | string | null;
  pfReferenceNumber?: string | null;
  referenceCode?: string | null;
}

export interface PfLeadDto {
  id: string;
  name: string;
  phone: string;
  email: string;
  status: string;
  stage: string;
  pfLeadId: string;
  summaryNotes: string;
  /** The PF listing reference the lead asked about, parsed out of the notes. */
  listingRef: string;
  interest: string;
  zone: string;
  compound: string;
  mode: string;
  leadType: string;
  budget: { min: number; max: number; currency: string } | null;
  assignedName: string;
  createdAt: string;
  contactedAt: string | null;
  contactedByName: string;
  contactChannel: string;
  contactNote: string;
  autoMessageAt: string | null;
  autoMessageCount: number;
  inboundMessageCount: number;
  lastOutboundMessageAt: string | null;
  isTest: boolean;
  /** The unit this lead asked about, when the reference is one of ours. */
  unit: {
    title: string;
    compound: string;
    zone: string;
    price: number;
    currency: string;
    bedrooms: number;
    areaSqm: number;
  } | null;
}

function num(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : 0;
  return Number.isFinite(n) ? n : 0;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The PF listing reference, as the webhook wrote it into summary_notes:
 * "PF Listing Ref: ABC-123". Seller leads carry a different sentence, so a
 * miss simply means "no listing reference", never a guess.
 */
function listingRefFromNotes(notes: string): string {
  const match = /PF Listing Ref:\s*([^\s,;]+)/i.exec(notes);
  return match ? match[1].trim() : '';
}

function toDto(row: PfLeadRow, units: Map<string, ListingRow>): PfLeadDto {
  const notes = str(row.summaryNotes);
  const listingRef = listingRefFromNotes(notes);
  const unitRow = listingRef ? units.get(listingRef.toLowerCase()) : undefined;
  const budgetMin = num(row.budgetMin);
  const budgetMax = num(row.budgetMax);

  return {
    id: String(row.id),
    name: str(row.fullName) || '(بدون اسم)',
    phone: str(row.phone),
    email: str(row.email),
    status: str(row.status),
    stage: str(row.stage),
    pfLeadId: str(row.pfLeadId),
    summaryNotes: notes,
    listingRef,
    interest: str(row.interest),
    zone: str(row.zone),
    compound: str(row.targetCompound),
    mode: str(row.mode),
    leadType: str(row.leadType),
    budget: budgetMax > 0 ? { min: budgetMin, max: budgetMax, currency: str(row.budgetCurrency) || 'EGP' } : null,
    assignedName: str(row.assignedName),
    createdAt: str(row.createdAt),
    contactedAt: row.contactedAt ?? null,
    contactedByName: str(row.contactedByName),
    contactChannel: str(row.contactChannel),
    contactNote: str(row.contactNote),
    autoMessageAt: row.autoMessageAt ?? null,
    autoMessageCount: num(row.autoMessageCount),
    inboundMessageCount: num(row.inboundMessageCount),
    lastOutboundMessageAt: row.lastOutboundMessageAt ?? null,
    isTest: row.isTest === true,
    unit: unitRow
      ? {
          title: str(unitRow.title),
          compound: str(unitRow.compound),
          zone: str(unitRow.zone),
          price: num(unitRow.price),
          currency: str(unitRow.priceCurrency) || 'EGP',
          bedrooms: num(unitRow.bedrooms),
          areaSqm: num(unitRow.areaSqm),
        }
      : null,
  };
}

/** Resolve the PF references on this page against our own inventory. */
async function unitsByReference(refs: string[]): Promise<Map<string, ListingRow>> {
  const wanted = [...new Set(refs.filter(Boolean))].slice(0, LISTING_LOOKUP_LIMIT);
  if (wanted.length === 0) return new Map();
  try {
    const rows = await listRecords<ListingRow>('listings', {
      where: [{ column: 'pfReferenceNumber', op: 'in', value: wanted }],
      limit: LISTING_LOOKUP_LIMIT,
    });
    const map = new Map<string, ListingRow>();
    for (const row of rows) {
      const ref = str(row.pfReferenceNumber).toLowerCase();
      if (ref) map.set(ref, row);
    }
    return map;
  } catch (err) {
    // The lead book must still render if the inventory lookup fails.
    logger.warn('[admin/pf-leads] listing lookup failed', err instanceof Error ? err.message : String(err));
    return new Map();
  }
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = new URL(req.url).searchParams;
  const limit = Math.min(Math.max(parseInt(params.get('limit') || String(LIST_LIMIT), 10) || LIST_LIMIT, 1), 500);

  try {
    // ── The normal path: the views exist (migration 074 applied). ──────────
    try {
      const numbersRows = await listRecords<NumbersRow>('v_admin_pf_lead_numbers', { limit: 1 });
      const numbers = numbersRows[0] ?? {};

      const [pendingRows, contactedRows] = await Promise.all([
        listRecords<PfLeadRow>('v_admin_pf_leads', {
          where: [{ column: 'isContacted', op: 'eq', value: false }],
          orderBy: { column: 'createdAt', ascending: false },
          limit,
        }),
        listRecords<PfLeadRow>('v_admin_pf_leads', {
          where: [{ column: 'isContacted', op: 'eq', value: true }],
          orderBy: { column: 'createdAt', ascending: false },
          limit,
        }),
      ]);

      const units = await unitsByReference([
        ...pendingRows.map((r) => listingRefFromNotes(str(r.summaryNotes))),
        ...contactedRows.map((r) => listingRefFromNotes(str(r.summaryNotes))),
      ]);

      return NextResponse.json({
        ok: true,
        tracking: 'recorded',
        numbers: {
          total: num(numbers.total),
          contacted: num(numbers.contacted),
          notContacted: num(numbers.notContacted),
          autoOnly: num(numbers.autoOnly),
          untouched: num(numbers.untouched),
          replied: num(numbers.replied),
          arrivedToday: num(numbers.arrivedToday),
          arrived7d: num(numbers.arrived7d),
          unassigned: num(numbers.unassigned),
          testRows: num(numbers.testRows),
          lastArrival: numbers.lastArrival ?? null,
          lastContactedAt: numbers.lastContactedAt ?? null,
          generatedAt: numbers.generatedAt ?? null,
        },
        pending: pendingRows.map((r) => toDto(r, units)),
        contacted: contactedRows.map((r) => toDto(r, units)),
        truncated: num(numbers.notContacted) > pendingRows.length || num(numbers.contacted) > contactedRows.length,
        me: { email: auth.email ?? '', role: auth.role ?? '' },
      });
    } catch (viewError) {
      // ── The honest path: the contact record does not exist in this DB. ───
      logger.warn(
        '[admin/pf-leads] contact views unavailable, falling back to the leads table',
        viewError instanceof Error ? viewError.message : String(viewError),
      );

      const rows = await listRecords<PfLeadRow>('leads', {
        where: [{ column: 'source', op: 'ilike', value: '%property-finder%' }],
        orderBy: { column: 'createdAt', ascending: false },
        limit,
      });
      const units = await unitsByReference(rows.map((r) => listingRefFromNotes(str(r.summaryNotes))));
      const dtos = rows.map((r) => toDto(r, units));

      return NextResponse.json({
        ok: true,
        tracking: 'not_recorded',
        numbers: {
          total: dtos.filter((d) => !d.isTest).length,
          contacted: null,
          notContacted: null,
          autoOnly: null,
          untouched: null,
          replied: null,
          arrivedToday: null,
          arrived7d: null,
          unassigned: dtos.filter((d) => !d.isTest && !d.assignedName).length,
          testRows: dtos.filter((d) => d.isTest).length,
          lastArrival: dtos[0]?.createdAt ?? null,
          lastContactedAt: null,
          generatedAt: new Date().toISOString(),
        },
        pending: dtos,
        contacted: [],
        truncated: rows.length >= limit,
        me: { email: auth.email ?? '', role: auth.role ?? '' },
      });
    }
  } catch (err) {
    logger.error('[admin/pf-leads] read failed', err instanceof Error ? err.message : String(err));
    return NextResponse.json(
      { error: 'Failed to read Property Finder leads', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
