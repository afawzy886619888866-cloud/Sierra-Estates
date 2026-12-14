import { randomUUID } from 'node:crypto';
import { insertRecord, listRecords } from '@sierra-estates/db';
import { syncRequestToSheet } from '@/lib/services/RequestSheetSyncService';
import { normalizeEgyptianPhone } from '@/lib/utils/phone';

export interface BuyerDemandInput {
  mode?: 'sale' | 'rent';
  name: string;
  phone: string;
  email?: string;
  zone?: string;
  type?: string;
  unitType?: string;
  budget?: string;
  budgetMax?: number;
  compounds?: string[];
  customCompound?: string;
  bedrooms?: number;
  finishing?: string;
  furnishing?: string;
  notes?: string;
  campaign?: string;
  discountPercent?: number;
  voucherCode?: string;
  dealType?: string;
  targetDate?: string;
  limit?: number;
}

export interface BuyerDemandTopMatch {
  unitCode: string;
  code: string;
  id: string;
  title: string;
  compound: string;
  unitType: string;
  mode: string;
  price: number | null;
  bedrooms: number | null;
  areaSqm: number | null;
  beds: number;
  area: number;
  egpM: number;
  priceFormatted: string;
  furnishing: string | null;
  score: number;
  reasons: string[];
  syncSource: string | null;
  scoreTier: string | null;
  aiScore: number;
}

export interface BuyerDemandResult {
  ok: true;
  success: true;
  id: string;
  requestId: string;
  requestCode?: string;
  matchedUnitCodes: string[];
  topMatches: BuyerDemandTopMatch[];
  /** The owner-inbox email alert; honest ok:false when nothing was sent. */
  email: { ok: boolean; transport?: string; to?: string; error?: string };
}

const EXCLUDED_STATUSES = new Set([
  'sold',
  'rented',
  'archived',
  'excluded',
  'broker excluded',
  'inactive',
  'cancelled',
]);

function extractUnitCode(row: Record<string, unknown>): string {
  const candidates = [
    row.Unit_Code,
    row.unit_code,
    row.unitCode,
    row.code,
    row.reference_number,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return typeof row.id === 'string' && row.id.trim().length > 0 ? row.id.trim() : '';
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function normalizeListingMode(row: Record<string, unknown>): 'sale' | 'rent' | '' {
  const raw = normalizeText(row.mode ?? row.deal_type ?? row.purpose ?? row.listing_type);
  if (raw.includes('rent') || raw.includes('إيجار')) return 'rent';
  if (raw.includes('sale') || raw.includes('resale') || raw.includes('بيع')) return 'sale';
  return '';
}

function extractNumeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = Number(value.replace(/[^\d.]/g, ''));
    if (Number.isFinite(cleaned) && cleaned > 0) return cleaned;
  }
  return null;
}

function formatMatchPrice(price: number | null, mode: 'sale' | 'rent'): { egpM: number; priceFormatted: string } {
  if (!price || !Number.isFinite(price) || price <= 0) {
    return { egpM: 0, priceFormatted: 'Price on request' };
  }
  if (mode === 'rent' || price <= 400_000) {
    return { egpM: 0, priceFormatted: `${Math.round(price).toLocaleString('en-US')} EGP/mo` };
  }
  const egpM = Number((price / 1_000_000).toFixed(2));
  const formattedM = price >= 500_000 ? `${egpM.toFixed(egpM % 1 === 0 ? 0 : 1)}M EGP` : `${Math.round(price).toLocaleString('en-US')} EGP`;
  return { egpM, priceFormatted: formattedM };
}

function computeCandidateScore(
  row: Record<string, unknown>,
  input: BuyerDemandInput
): { score: number; match: BuyerDemandTopMatch } | null {
  const unitCode = extractUnitCode(row);
  if (!unitCode) return null;

  const cityNorm = normalizeText(row.city);
  const currencyNorm = normalizeText(row.price_currency ?? row.priceCurrency);
  if (cityNorm === 'dubai' || currencyNorm === 'aed') return null;

  const status = normalizeText(row.status ?? row.availability);
  if (status && EXCLUDED_STATUSES.has(status)) return null;

  const scoreTierRaw =
    typeof row.score_tier === 'string'
      ? row.score_tier
      : typeof row.scoreTier === 'string'
        ? row.scoreTier
        : typeof row.tier === 'string'
          ? row.tier
          : null;

  let score = 0;
  const reasons: string[] = [];
  if (scoreTierRaw === 'tier_1_top_ad') score += 1000;
  else if (scoreTierRaw === 'tier_1_broker_top') score += 900;
  else if (scoreTierRaw === 'tier_1') score += 800;
  else if (scoreTierRaw === 'tier_2_search_only') score += 100;

  const aiScore = Number(row.ai_score ?? row.aiScore ?? 0);
  if (Number.isFinite(aiScore)) score += aiScore;

  const requestedMode = input.mode ?? (input.dealType === 'rent' ? 'rent' : 'sale');
  const listingMode = normalizeListingMode(row);
  if (listingMode) {
    score += listingMode === requestedMode ? 200 : -500;
  }

  const compoundRaw = String(row.compound ?? row.compound_name ?? row.zone ?? row.location ?? '').trim();
  const compoundLower = compoundRaw.toLowerCase();
  const wantedTargets = [
    ...(input.compounds ?? []),
    ...(input.customCompound ? [input.customCompound] : []),
    ...(input.zone ? input.zone.split(',').map((s) => s.trim()) : []),
  ]
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (wantedTargets.length > 0 && compoundLower) {
    const hasCompoundMatch = wantedTargets.some(
      (target) => compoundLower.includes(target) || target.includes(compoundLower)
    );
    if (hasCompoundMatch) {
      score += 150;
      reasons.push('Compound match');
    }
  }

  const price = extractNumeric(row.price ?? row.price_egp ?? row.asking_price);
  if (price !== null && typeof input.budgetMax === 'number' && input.budgetMax > 0) {
    if (price <= input.budgetMax * 1.15) {
      score += 80;
      reasons.push('Within budget');
    } else if (price > input.budgetMax * 1.5) {
      score -= 100;
    }
  }

  const requestedUnitType = normalizeText(input.unitType ?? input.type);
  const listingUnitTypeRaw = String(row.unit_type ?? row.unitType ?? row.property_type ?? row.propertyType ?? '').trim();
  if (requestedUnitType && listingUnitTypeRaw.toLowerCase().includes(requestedUnitType)) {
    score += 40;
    reasons.push('Unit type match');
  }

  const bedrooms = extractNumeric(row.bedrooms ?? row.beds);
  if (bedrooms !== null && typeof input.bedrooms === 'number' && bedrooms >= input.bedrooms) {
    score += 30;
    reasons.push('Bedrooms match');
  }

  const furnishingRaw = String(
    row.furnishing_status ?? row.furnishingStatus ?? row.finishing_type ?? row.finishingType ?? ''
  ).trim();
  const requestedFurnishing = normalizeText(input.furnishing ?? input.finishing);
  if (requestedFurnishing && furnishingRaw) {
    const fLow = furnishingRaw.toLowerCase();
    if (fLow.includes(requestedFurnishing) || requestedFurnishing.includes(fLow)) {
      score += 25;
      reasons.push('Furnishing match');
    }
  }

  const syncSource = typeof (row.sync_source ?? row.syncSource) === 'string'
    ? String(row.sync_source ?? row.syncSource)
    : null;
  if (syncSource === 'whatsapp-30d-harvest') {
    score += 15;
    reasons.push('Fresh harvested inventory');
  }

  const areaSqm = extractNumeric(row.area_sqm ?? row.areaSqm ?? row.bua ?? row.area);
  const effectiveMode = listingMode || requestedMode;
  const { egpM, priceFormatted } = formatMatchPrice(price, effectiveMode);

  return {
    score,
    match: {
      unitCode,
      code: unitCode,
      id: typeof row.id === 'string' && row.id ? row.id : unitCode,
      title: String(
        row.title ?? row.pf_title ?? [listingUnitTypeRaw, compoundRaw].filter(Boolean).join(' · ')
      ),
      compound: compoundRaw,
      unitType: listingUnitTypeRaw,
      mode: effectiveMode,
      price,
      bedrooms,
      areaSqm,
      beds: bedrooms ?? 0,
      area: areaSqm ?? 0,
      egpM,
      priceFormatted,
      furnishing: furnishingRaw || null,
      score: Math.round(score),
      reasons: reasons.length > 0 ? reasons : ['Verified New Cairo inventory'],
      syncSource,
      scoreTier: scoreTierRaw,
      aiScore: Number.isFinite(aiScore) ? aiScore : 0,
    },
  };
}

export async function processBuyerDemandRequest(input: BuyerDemandInput): Promise<BuyerDemandResult> {
  let candidateRows: Record<string, unknown>[] = [];
  try {
    let listed: Record<string, unknown>[] = [];
    try {
      listed = await listRecords<Record<string, unknown>>('listings', {
        orderBy: { column: 'updatedAt', ascending: false },
        limit: 500,
      });
    } catch {
      listed = await listRecords<Record<string, unknown>>('listings', { limit: 500 });
    }
    if (Array.isArray(listed)) {
      candidateRows = listed;
    }

    // When the table is large (500 rows saturated), also pull freshly harvested
    // WhatsApp units explicitly so newly captured inventory always enters ranking.
    if (candidateRows.length >= 500) {
      try {
        const freshHarvested = await listRecords<Record<string, unknown>>('listings', {
          where: [
            { column: 'syncSource', op: 'eq', value: 'whatsapp-30d-harvest' },
            { column: 'publishToClient', op: 'eq', value: true },
          ],
          orderBy: { column: 'updatedAt', ascending: false },
          limit: 200,
        });
        if (Array.isArray(freshHarvested) && freshHarvested.length > 0) {
          const seenKeys = new Set(candidateRows.map((r) => extractUnitCode(r)).filter(Boolean));
          for (const hr of freshHarvested) {
            const k = extractUnitCode(hr);
            if (k && !seenKeys.has(k)) {
              seenKeys.add(k);
              candidateRows.push(hr);
            }
          }
        }
      } catch {
        // Best-effort secondary merge
      }
    }
  } catch {
    candidateRows = [];
  }

  const maxMatches = Math.min(8, Math.max(1, input.limit ?? 3));
  const ranked = candidateRows
    .map((row) => computeCandidateScore(row, input))
    .filter((item): item is { score: number; match: BuyerDemandTopMatch } => item !== null)
    .sort((a, b) => b.score - a.score);

  const seenCodes = new Set<string>();
  const topMatches: BuyerDemandTopMatch[] = [];
  for (const item of ranked) {
    if (seenCodes.has(item.match.unitCode)) continue;
    seenCodes.add(item.match.unitCode);
    topMatches.push(item.match);
    if (topMatches.length >= maxMatches) break;
  }

  const matchedUnitCodes = topMatches.map((m) => m.unitCode);
  const normalizedPhone = normalizeEgyptianPhone(input.phone) || input.phone.trim();
  const requestId = `REQ-${randomUUID().slice(0, 8).toUpperCase()}`;
  const compoundList = [
    ...(input.compounds ?? []),
    ...(input.customCompound ? [input.customCompound] : []),
  ]
    .map((s) => s.trim())
    .filter(Boolean);
  const preferredZone = compoundList.join(', ') || input.zone?.trim() || '';
  const resolvedUnitType = input.unitType?.trim() || input.type?.trim() || '';
  const resolvedMode = input.mode === 'rent' ? 'rent' : 'resale';
  const resolvedBudget =
    input.budget?.trim() ||
    (typeof input.budgetMax === 'number' && input.budgetMax > 0
      ? `Up to ${input.budgetMax.toLocaleString()} EGP`
      : 'Open');
  const createdAt = new Date().toISOString();
  const txType =
    input.dealType?.toLowerCase() === 'rent' || input.mode === 'rent'
      ? 'Rent'
      : input.dealType === 'Primary'
        ? 'Primary'
        : input.dealType === 'Advisory'
          ? 'Advisory'
          : 'Sale';

  // 1. Canonical public.client_requests write (real schema columns only)
  let persistedRequestCode = requestId;
  try {
    const crInserted = await insertRecord<{ id?: string; requestCode?: string }>('client_requests', {
      requestCode: requestId,
      clientName: input.name.trim(),
      phoneNormalized: normalizedPhone,
      email: input.email?.trim() || null,
      transactionType: txType,
      propertyType: resolvedUnitType || null,
      compoundZone: preferredZone || null,
      budgetEgp: input.budgetMax ?? null,
      bedrooms: input.bedrooms ?? null,
      promoApplied: input.campaign
        ? `${input.campaign}${input.discountPercent != null ? ` (${input.discountPercent}% off)` : ''}`
        : input.voucherCode
          ? `Voucher ${input.voucherCode}`
          : null,
      matchedUnitCodes,
      status: 'New',
      notes: input.notes?.trim() || null,
      source: 'website_request',
      createdAt,
    });
    if (crInserted?.requestCode) {
      persistedRequestCode = crInserted.requestCode;
    }
  } catch {
    // Non-fatal in mocked unit test environments
  }

  // 2. Legacy public.inquiries projection (STRICTLY real columns on inquiries)
  try {
    await insertRecord('inquiries', {
      id: requestId,
      mode: input.mode ?? 'sale',
      name: input.name.trim(),
      phone: normalizedPhone,
      email: input.email?.trim() || null,
      zone: preferredZone,
      propertyType: resolvedUnitType,
      budget: resolvedBudget,
      status: 'new',
      source: 'website_request',
      notes: input.notes?.trim() || null,
      createdAt,
    });
  } catch {
    // Best-effort persistence on the inquiries projection
  }

  // 3. Admin CRM Leads board projection (public.leads)
  try {
    const structuredSummary = [
      `[Intent: ${txType}]`,
      preferredZone ? `[Compound: ${preferredZone}]` : null,
      resolvedUnitType ? `[Unit: ${resolvedUnitType}]` : null,
      input.bedrooms != null ? `[Beds: ${input.bedrooms}]` : null,
      input.furnishing ? `[Furnishing: ${input.furnishing}]` : null,
      `[Budget: ${resolvedBudget}]`,
      matchedUnitCodes.length > 0 ? `[Matches: ${matchedUnitCodes.join(', ')}]` : null,
      input.notes?.trim() ? `[Notes: ${input.notes.trim()}]` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    await insertRecord('leads', {
      fullName: input.name.trim(),
      phone: normalizedPhone,
      email: input.email?.trim() || null,
      channel: 'web',
      mode: input.mode ?? 'sale',
      source: 'website',
      originChannel: 'website_request_landing',
      status: 'new',
      stage: 'inbound',
      phase: 'acquisition',
      priority: 'warm',
      via: 'Website /request',
      zone: preferredZone || null,
      interest: resolvedUnitType || 'General Inquiry',
      capitalAllocation: resolvedBudget,
      summaryNotes: structuredSummary,
      metadata: {
        requestId: persistedRequestCode,
        matchedUnitCodes,
        campaign: input.campaign ?? null,
        discountPercent: input.discountPercent ?? null,
        voucherCode: input.voucherCode ?? null,
        furnishing: input.furnishing ?? null,
        finishing: input.finishing ?? null,
        targetDate: input.targetDate ?? null,
        compounds: compoundList,
        unitType: resolvedUnitType || null,
        bedrooms: input.bedrooms ?? null,
        budgetMax: input.budgetMax ?? null,
      },
      createdAt,
      updatedAt: createdAt,
    });
  } catch {
    // Non-fatal Admin CRM mirror
  }

  // 4. Google Sheets Client_Requests mirror
  try {
    await syncRequestToSheet({
      id: persistedRequestCode,
      type: 'buyer_demand',
      clientName: input.name.trim(),
      clientPhone: normalizedPhone,
      clientEmail: input.email?.trim() || '',
      mode: resolvedMode,
      preferredZone,
      unitType: resolvedUnitType,
      bedrooms: input.bedrooms,
      budget: resolvedBudget,
      finishing: input.furnishing?.trim() || input.finishing?.trim() || 'Any',
      campaign: input.campaign?.trim() || '',
      voucherCode: input.voucherCode?.trim() || '',
      targetDate: input.targetDate?.trim() || '',
      matchedUnits: matchedUnitCodes,
      status: 'new',
      notes: input.notes?.trim() || '',
      createdAt,
      source: 'website_request',
    });
  } catch {
    // Non-blocking mirror sync failure must not block user confirmation
  }

  // 5. Sales Advisor Telegram notification (HTML-escaped)
  try {
    const { sendTelegramNotification, formatClientRequestMessage } = await import('@/lib/services/TelegramNotifier');
    await sendTelegramNotification(
      formatClientRequestMessage({
        requestId: persistedRequestCode,
        clientName: input.name.trim(),
        phone: normalizedPhone,
        transactionType: txType,
        propertyType: resolvedUnitType || null,
        compoundZone: preferredZone || null,
        budgetEgp: input.budgetMax ?? null,
        bedrooms: input.bedrooms ?? null,
        promoApplied: input.campaign
          ? `${input.campaign}${input.discountPercent != null ? ` (${input.discountPercent}% off)` : ''}`
          : null,
        matchedUnitCodes,
        notes: input.notes?.trim() || null,
      }),
      { role: 'sales_advisor' }
    ).catch(() => {});
  } catch {
    // Non-blocking Telegram alert
  }

  // 6. Owner-inbox email alert (the same lane processClientRequest fires).
  let email: { ok: boolean; transport?: string; to?: string; error?: string } = {
    ok: false,
    error: 'not_attempted',
  };
  try {
    const { sendClientRequestEmail } = await import('@/lib/services/EmailNotifier');
    email = await sendClientRequestEmail({
      requestCode: persistedRequestCode,
      clientName: input.name.trim(),
      phone: normalizedPhone,
      email: input.email?.trim() || null,
      transactionType: txType,
      propertyType: resolvedUnitType || null,
      compoundZone: preferredZone || null,
      budgetEgp: input.budgetMax ?? null,
      bedrooms: input.bedrooms ?? null,
      promoApplied: input.campaign
        ? `${input.campaign}${input.discountPercent != null ? ` (${input.discountPercent}% off)` : ''}`
        : input.voucherCode
          ? `Voucher ${input.voucherCode}`
          : null,
      notes: input.notes?.trim() || null,
      matchedUnitCodes,
      source: 'website_request',
    });
  } catch (err) {
    email = { ok: false, error: `email_notifier_threw: ${err instanceof Error ? err.message : String(err)}` };
  }

  return {
    ok: true,
    success: true,
    id: persistedRequestCode,
    requestId: persistedRequestCode,
    requestCode: persistedRequestCode,
    matchedUnitCodes,
    topMatches,
    email,
  };
}
