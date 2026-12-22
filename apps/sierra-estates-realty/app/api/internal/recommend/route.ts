import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { listRecords } from '@sierra-estates/db';
import { PropertyMatchmaker, type PropertyListing, type ClientProfile } from '@sierra-estates/agents-core';

/**
 * POST /api/internal/recommend — rank the REAL catalogue against a client profile.
 *
 * 2026-12-20: this route answered from `SAMPLE_LUXURY_INVENTORY`, four invented
 * villas and penthouses with invented prices, under `mockMode: true`. A caller
 * (the concierge, the WhatsApp agents) could not tell them from stock, and the
 * invented rows were ranked and quoted as if they were listings we hold. The
 * samples are gone: the route reads `listings` and, when that read fails, says
 * so with a 503 instead of serving something that does not exist.
 */

/** Rows the matcher may consider per request. Bounded, newest-first. */
const INVENTORY_SCAN_LIMIT = 500;

type Row = Record<string, unknown>;

/** One stored row as a matcher listing, or null when it is not a usable unit. */
function toListing(r: Row): PropertyListing | null {
  const id = String(r.id ?? r.code ?? '').trim();
  const compound = String(r.compound ?? r.location ?? '').trim();
  const price = Number(r.price ?? 0);
  if (!id || !compound || !(price > 0)) return null;
  return {
    id,
    sierraCode: String(r.code ?? r.sierraCode ?? '') || undefined,
    title: String(r.title ?? r.name ?? `${compound} unit`),
    compound,
    type: String(r.propertyType ?? r.property_type ?? r.type ?? 'Unit'),
    price,
    area_sqm: Number(r.areaSqm ?? r.area_sqm ?? r.area ?? 0),
    bedrooms: Number(r.bedrooms ?? r.beds ?? 0),
    finishing: String(r.finishingType ?? r.finishing ?? ''),
    features: Array.isArray(r.features) ? (r.features as string[]) : undefined,
  };
}

/** The real catalogue. Throws when the read fails — never falls back to examples. */
async function readInventory(): Promise<PropertyListing[]> {
  const rows = await listRecords<Row>('listings', {
    orderBy: { column: 'updatedAt', ascending: false },
    limit: INVENTORY_SCAN_LIMIT,
  });
  const out: PropertyListing[] = [];
  for (const row of rows) {
    const listing = toListing(row);
    if (listing) out.push(listing);
  }
  return out;
}

/** Stable reference for the same profile against the same matches. */
function recommendationId(clientId: string, codes: string[]): string {
  return `rec-${createHash('sha1').update(`${clientId}|${codes.join(',')}`).digest('hex').slice(0, 12)}`;
}

function unavailable(reason: string) {
  return NextResponse.json({ success: false, error: reason }, { status: 503 });
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const clientProfile: ClientProfile = {
    targetCompound: searchParams.get('compound') || undefined,
    budgetMax: searchParams.get('maxPrice') ? Number(searchParams.get('maxPrice')) : undefined,
    propertyType: searchParams.get('type') || undefined,
  };

  let inventory: PropertyListing[];
  try {
    inventory = await readInventory();
  } catch {
    return unavailable('inventory_unavailable');
  }

  const matches = PropertyMatchmaker.rankProperties(inventory, clientProfile, 5);
  return NextResponse.json({
    success: true,
    total: matches.length,
    considered: inventory.length,
    matches,
    source: 'listings',
    timestamp: new Date().toISOString(),
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const clientProfile: ClientProfile = {
    targetCompound: body.targetCompound || body.compound,
    propertyType: body.propertyType || body.type,
    budgetMin: body.budgetMin,
    budgetMax: body.budgetMax || body.budget,
    minBedrooms: body.minBedrooms || body.bedrooms,
    finishing: body.finishing,
    urgency: body.urgency,
  };

  let inventory: PropertyListing[];
  try {
    inventory = await readInventory();
  } catch {
    return unavailable('inventory_unavailable');
  }

  const matches = PropertyMatchmaker.rankProperties(inventory, clientProfile, Number(body.limit) || 5);
  const listingCodes = matches.map((m) => m.property.sierraCode || m.property.id);
  const clientId = String(body.clientId || 'broadcast');

  const recommendation = {
    recommendationId: recommendationId(clientId, listingCodes),
    clientId,
    listingCodes,
    matchScore: matches.length > 0 ? matches[0].matchScore / 100 : 0,
    topMatches: matches,
    rationale: matches.length > 0 ? matches[0].reasons.join(' · ') : 'No unit in the catalogue matches this profile.',
    suggestedAction: body.suggestedAction || 'send_whatsapp',
    timestamp: new Date().toISOString(),
  };

  return NextResponse.json({ success: true, considered: inventory.length, recommendation, source: 'listings' });
}
