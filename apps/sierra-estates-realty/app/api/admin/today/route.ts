/**
 * /api/admin/today — the per-employee morning screen.
 *
 *   GET            → my own screen (the signed-in user's clients + matches)
 *   GET ?employee=<profiles.id>
 *                  → that employee's screen; allowed only to a role that
 *                    already holds `leads:read:all` (the same permission the
 *                    admin already uses to see the whole pipeline)
 *   GET ?employee=unassigned
 *                  → the requests no employee owns (team viewers only)
 *
 * OWNERSHIP: public.client_requests.assigned_agent, the assignment that already
 * exists. No new ownership column, no second matcher: the units under each
 * client are the codes the existing matcher stored in matched_unit_codes,
 * resolved against public.listings. Codes that resolve to no listing are
 * reported back as stale instead of being hidden or replaced with a guess.
 *
 * Read-only. Nothing here writes a row.
 */

import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { isAdminPortalRole, roleHasPermission } from '@/lib/types';
import { logger } from '@/lib/logger';
import {
  buildClientMessage,
  buildWhatsAppUrl,
  EMPLOYEE_ROLES,
  classifyRequests,
  describeLooking,
  groupNameOf,
  isPlaceholderPhone,
  matchedCodes,
  originOf,
  type ClientRequestRow,
  type StaffMember,
} from '@/lib/morning/owner-match';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Upper bound on the request rows one screen may read (oldest are dropped). */
const REQUEST_SCAN_LIMIT = 5000;
const REQUEST_PAGE_SIZE = 1000;
/** Clients rendered per screen; the rest are counted, never silently lost. */
const CLIENTS_RETURNED = 60;
/** PostgREST `in` lists stay short so the URL never gets rejected. */
const CODES_PER_QUERY = 40;

interface ListingUnit {
  code: string;
  found: boolean;
  title?: string | null;
  compound?: string | null;
  propertyType?: string | null;
  dealType?: string | null;
  price?: number | null;
  currency?: string | null;
  bedrooms?: number | null;
  areaSqm?: number | null;
  status?: string | null;
}

const LISTING_COLUMNS = [
  'id',
  'code',
  'ref_id',
  'title',
  'title_ar',
  'compound',
  'property_type',
  'deal_type',
  'price',
  'price_currency',
  'bedrooms',
  'area_sqm',
  'status',
].join(', ');

function isLiveStaff(row: Record<string, unknown>): boolean {
  const status = typeof row.status === 'string' ? row.status.trim().toLowerCase() : '';
  return status !== 'suspended' && status !== 'deleted';
}

function toStaff(row: Record<string, unknown>): StaffMember {
  return {
    id: String(row.id ?? ''),
    email: (row.email as string | null) ?? null,
    name: (row.fullName as string | null) ?? (row.name as string | null) ?? null,
    role: (row.role as string | null) ?? null,
    status: (row.status as string | null) ?? null,
  };
}

/** Read every client request the screen may need, in bounded pages. */
async function loadClientRequests(): Promise<ClientRequestRow[]> {
  const rows: ClientRequestRow[] = [];
  for (let offset = 0; offset < REQUEST_SCAN_LIMIT; offset += REQUEST_PAGE_SIZE) {
    const page = (await listRecords('client_requests', {
      select:
        'id, request_code, client_name, phone_normalized, transaction_type, property_type, compound_zone, budget_egp, area_sqm, bedrooms, matched_unit_codes, assigned_agent, status, source, created_at',
      orderBy: { column: 'created_at', ascending: false },
      limit: REQUEST_PAGE_SIZE,
      offset,
    })) as unknown as ClientRequestRow[];
    rows.push(...page);
    if (page.length < REQUEST_PAGE_SIZE) break;
  }
  return rows;
}

/**
 * Resolve matched unit codes against the inventory. The matcher stores the
 * codes it saw (listing `code`, `unit_code`, or `ref_id` depending on the
 * runtime that wrote them), so all three columns are tried. A code that is in
 * none of them is stale: the unit is gone from the inventory, and the screen
 * says so rather than presenting the code as a live match.
 */
async function resolveUnits(codes: readonly string[]): Promise<Map<string, ListingUnit>> {
  const resolved = new Map<string, ListingUnit>();
  if (codes.length === 0) return resolved;

  const byCode = new Map<string, Record<string, unknown>>();
  const lookup = async (column: string) => {
    for (let i = 0; i < codes.length; i += CODES_PER_QUERY) {
      const chunk = codes.slice(i, i + CODES_PER_QUERY);
      try {
        const rows = (await listRecords('listings', {
          select: LISTING_COLUMNS,
          where: [{ column, op: 'in', value: chunk }],
          limit: chunk.length * 4,
        })) as unknown as Record<string, unknown>[];
        for (const row of rows) {
          for (const key of [row.code, row.unitCode, row.refId]) {
            const value = typeof key === 'string' ? key.trim() : '';
            if (value && !byCode.has(value)) byCode.set(value, row);
          }
        }
      } catch (err) {
        // `unit_code` is not guaranteed on every database (the column arrived
        // with the owner-verification work). A missing column must not take
        // the whole screen down; the other two lookups still resolve codes.
        logger.warn(
          `[admin/today] listing lookup by ${column} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  };

  await lookup('code');
  await lookup('ref_id');
  await lookup('unit_code');

  for (const code of codes) {
    const row = byCode.get(code);
    resolved.set(
      code,
      row
        ? {
            code,
            found: true,
            title: (row.title as string | null) ?? (row.titleAr as string | null) ?? null,
            compound: (row.compound as string | null) ?? null,
            propertyType: (row.propertyType as string | null) ?? null,
            dealType: (row.dealType as string | null) ?? null,
            price: row.price == null ? null : Number(row.price),
            currency: (row.priceCurrency as string | null) ?? null,
            bedrooms: row.bedrooms == null ? null : Number(row.bedrooms),
            areaSqm: row.areaSqm == null ? null : Number(row.areaSqm),
            status: (row.status as string | null) ?? null,
          }
        : { code, found: false },
    );
  }
  return resolved;
}

export async function GET(req: NextRequest) {
  const auth = await verifyRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();
  if (!isAdminPortalRole(auth.role)) {
    return NextResponse.json(
      { error: 'This screen is for staff accounts.', code: 'FORBIDDEN' },
      { status: 403 },
    );
  }

  // Anyone who can already read the whole pipeline may open a colleague's
  // screen; everyone else is held to their own.
  const canViewTeam = roleHasPermission(auth.role, 'leads:read:all');
  const requested = (new URL(req.url).searchParams.get('employee') ?? '').trim();

  try {
    const staffRows = (await listRecords('profiles', {
      select: 'id, email, full_name, role, status',
      where: [{ column: 'role', op: 'in', value: [...EMPLOYEE_ROLES] }],
      orderBy: { column: 'full_name', ascending: true },
      limit: 300,
    })) as unknown as Record<string, unknown>[];

    const staff = staffRows.filter(isLiveStaff).map(toStaff);
    // Resolve the signed-in person to their profiles row: by id first (the
    // session uid is the profile id), then by email for sessions minted before
    // a profile existed.
    const selfByUid = auth.uid ? staff.find((member) => member.id === auth.uid) : undefined;
    const selfByEmail = staff.find(
      (member) =>
        typeof member.email === 'string' &&
        typeof auth.email === 'string' &&
        member.email.toLowerCase() === auth.email.toLowerCase(),
    );
    const self: StaffMember = selfByUid ??
      selfByEmail ?? {
        id: auth.uid ?? '',
        email: auth.email ?? null,
        // No profile row: use the address, never an invented display name.
        name: auth.email ? auth.email.split('@')[0] : null,
        role: auth.role ?? null,
      };

    const wantsUnassigned = requested === 'unassigned';
    const targetMember = requested && !wantsUnassigned ? staff.find((m) => m.id === requested) : undefined;
    const targetIsSelf = !requested || (targetMember ? targetMember.id === self.id : false);

    if (!targetIsSelf && !canViewTeam) {
      return NextResponse.json(
        {
          error: 'Your role can only open your own screen.',
          code: 'FORBIDDEN',
        },
        { status: 403 },
      );
    }
    if (requested && !wantsUnassigned && !targetMember) {
      return NextResponse.json(
        { error: 'That employee is not an active staff account.', code: 'NOT_FOUND' },
        { status: 404 },
      );
    }

    const requests = await loadClientRequests();
    const classified = classifyRequests(requests, staff);

    const employees = canViewTeam
      ? staff.map((member) => ({
          id: member.id,
          name: member.name,
          email: member.email,
          role: member.role,
          status: member.status,
          clientCount: classified.byMember.get(member.id)?.length ?? 0,
        }))
      : [];

    const target = wantsUnassigned
      ? { id: 'unassigned', name: 'غير مسند', email: null, role: null, status: null }
      : targetIsSelf
        ? { ...self }
        : { ...targetMember! };

    const targetRows = wantsUnassigned
      ? classified.unassigned
      : (classified.byMember.get(target.id) ?? []);

    const shownRows = targetRows.slice(0, CLIENTS_RETURNED);
    const codes = [...new Set(shownRows.flatMap((row) => matchedCodes(row.matchedUnitCodes)))];
    const units = await resolveUnits(codes);

    const clients = shownRows.map((row) => {
      const rowCodes = matchedCodes(row.matchedUnitCodes);
      const resolved = rowCodes.map((code) => units.get(code) ?? { code, found: false });
      const liveUnits = resolved.filter((unit) => unit.found);
      const staleCodes = resolved.filter((unit) => !unit.found).map((unit) => unit.code);
      const looking = describeLooking(row);
      const text = buildClientMessage({
        clientName: row.clientName,
        looking,
        // The button opens WhatsApp on the device of the person looking at the
        // screen, so the message is signed by them — the employee when they
        // open their own screen, the manager when they open a colleague's.
        employeeName: self.name ?? target.name,
        hasUnits: liveUnits.length > 0,
      });
      return {
        id: row.id,
        code: row.requestCode ?? null,
        clientName: row.clientName ?? null,
        phone: row.phoneNormalized ?? null,
        status: row.status ?? null,
        createdAt: row.createdAt ?? null,
        looking,
        transactionType: row.transactionType ?? null,
        propertyType: row.propertyType ?? null,
        compoundZone: row.compoundZone ?? null,
        budgetEgp: row.budgetEgp == null ? null : Number(row.budgetEgp),
        areaSqm: row.areaSqm == null ? null : Number(row.areaSqm),
        bedrooms: row.bedrooms == null ? null : Number(row.bedrooms),
        units: liveUnits,
        staleCodes,
        /** How many codes the matcher stored, live or not. */
        matchedCodeCount: rowCodes.length,
        // A placeholder number (the harvested +201000000000 rows) yields no
        // link: an employee must never start the day with a button that dials
        // nobody.
        hasUsablePhone: !isPlaceholderPhone(row.phoneNormalized),
        source: row.source ?? null,
        origin: originOf(row.source),
        sourceGroup: groupNameOf(row.source),
        whatsappUrl: buildWhatsAppUrl(row.phoneNormalized, text),
        whatsappText: text,
      };
    });

    const assignedTotal = [...classified.byMember.values()].reduce((sum, list) => sum + list.length, 0);

    return NextResponse.json(
      {
        ok: true,
        generatedAt: new Date().toISOString(),
        viewer: {
          id: self.id,
          name: self.name,
          email: self.email,
          role: self.role,
          canViewTeam,
        },
        target,
        employees,
        clients,
        clientTotal: targetRows.length,
        clientLimit: CLIENTS_RETURNED,
        totals: {
          requests: requests.length,
          assigned: assignedTotal,
          unassigned: classified.unassigned.length,
          unknownOwner: classified.unknownOwners.reduce((sum, entry) => sum + entry.count, 0),
        },
        unknownOwners: classified.unknownOwners.slice(0, 10),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    logger.error('[admin/today] failed to build the morning screen', err);
    return NextResponse.json(
      { error: 'The morning screen could not be built right now.', code: 'INTERNAL' },
      { status: 500 },
    );
  }
}
