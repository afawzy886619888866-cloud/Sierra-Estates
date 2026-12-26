import { randomUUID } from 'node:crypto';
import { insertRecord, listRecords } from '@sierra-estates/db';
import { syncRequestToSheet } from '@/lib/services/RequestSheetSyncService';
import { normalizeEgyptianPhone } from '@/lib/utils/phone';
import { COMPOUND_CATALOG } from '@/lib/site/compound-catalog';
import { logger } from '@/lib/logger';

/** Minimal shape of the db layer's where clause (op is an open union). */
type WhereClauseLike = { column: string; op: 'ilike'; value: string };

export interface BuyerDemandInput {
  mode?: 'sale' | 'rent';
  /**
   * What the visitor answered to the three requirement questions, verbatim:
   * a real value, or 'unsure' when they picked "not sure yet". Absent means
   * the question was never put to them. The two are different facts and this
   * field is what keeps them apart.
   */
  requirement?: { mode?: string; bedrooms?: string; budget?: string };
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
  /** Rental term in months. Absent for a purchase, which has no term. */
  durationMonths?: number;
  /** Whether the visitor opted in to WhatsApp follow-up messages. */
  whatsappOptIn?: boolean;
  /** The unit the request was made from, when the flow started on a listing
   * page (migration 20261211_063 → inquiries.listing_id). Optional: the
   * /request flow without a unit context keeps working unchanged. */
  listingId?: string;
  limit?: number;
}

export interface BuyerDemandTopMatch {
  unitCode: string;
  /** Present only when this unit came from a relaxed pass, naming the stage. */
  relaxation?: string;
  /** The listing states no bedroom count, so the fit cannot be confirmed. */
  bedroomsUnconfirmed?: boolean;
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

/** One attempt to write the request somewhere the business actually reads. */
export interface PersistenceAttempt {
  table: string;
  ok: boolean;
  error?: string;
}

/** Where a request ended up. `stored: false` means it went nowhere. */
export interface PersistenceStatus {
  stored: boolean;
  table: string | null;
  attempts: PersistenceAttempt[];
}

/** Everything the owner alerts need, handed to the route so it can defer them. */
export type AlertPlan = Parameters<typeof deliverOwnerAlerts>[0];

export interface BuyerDemandResult {
  /** True only when at least one row was actually written. */
  ok: boolean;
  success: boolean;
  /** Where the request landed, and what failed trying. */
  persistence: PersistenceStatus;
  /** Present when the caller asked to send the owner alerts after responding. */
  alertPlan?: AlertPlan;
  id: string;
  requestId: string;
  requestCode?: string;
  matchedUnitCodes: string[];
  topMatches: BuyerDemandTopMatch[];
  /** The owner-inbox email alert; honest ok:false when nothing was sent. */
  email: { ok: boolean; transport?: string; to?: string; error?: string };
  /** Per-channel delivery of the owner alert (telegram sent/skipped/failed). */
  notification?: {
    ok: boolean;
    text: string;
    channels: { channel: string; ok: boolean; status: string; target?: string; error?: string }[];
  } | null;
  /** Why units were dropped before ranking, so "0 matches" is explainable. */
  matchFunnel?: {
    rejectedByReason?: Record<string, number>;
    relaxations?: string[];
    exact?: boolean;
    matcherVersion?: string;
    unconfirmedBedrooms?: number;
    matchStage?: 'strict' | 'relaxed' | 'none';
    /** True when every returned unit is in a compound the visitor picked. */
    compoundExact?: boolean;
    /** Set when a compound request was answered from the surrounding zone. */
    compoundFallback?: { requested: string[]; zone: string } | null;
    candidates: number;
    rejectedByHardFilter: number;
    rejectedNoPhoto: number;
    matched: number;
  };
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

export function computeCandidateScore(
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
  const asksForBedrooms = typeof input.bedrooms === 'number' && input.bedrooms > 0;
  // A unit that never states its bedroom count is not evidence that it fits, so
  // it is labelled rather than excluded - and it can never make a request read
  // as an exact match.
  const bedroomsUnconfirmed = asksForBedrooms && (bedrooms === null || bedrooms <= 0);
  if (bedrooms !== null && typeof input.bedrooms === 'number' && bedrooms >= input.bedrooms) {
    score += 30;
    reasons.push('Bedrooms match');
  } else if (bedroomsUnconfirmed) {
    reasons.push('Bedrooms unconfirmed');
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
      ...(bedroomsUnconfirmed ? { bedroomsUnconfirmed: true } : {}),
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

/** Photo URLs on a listing row, whatever shape the source used. */
export function listingPhotoUrls(row: Record<string, unknown>): string[] {
  const out: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) out.push(value.trim());
  };
  push(row.image);
  push(row.img);
  push(row.photoUrl);
  push(row.coverImage);
  const many = row.images ?? row.photos ?? row.imageUrls;
  if (Array.isArray(many)) {
    for (const item of many) {
      if (typeof item === 'string') push(item);
      else if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        push(record.url ?? record.src ?? record.href);
      }
    }
  } else if (typeof many === 'string') {
    const text = many.trim();
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) parsed.forEach((item) => push(item));
      } catch {
        /* not JSON, treat as a single url below */
      }
    } else if (text.includes(',')) {
      text.split(',').forEach((item) => push(item));
    } else {
      push(text);
    }
  }
  return out;
}

/**
 * A clean photo means a real hosted image, not a placeholder and not a broken
 * link. The catalog carries shared and dummy image URLs, which is exactly what
 * the poster review flagged, so the check is explicit rather than "has images".
 */
export function hasCleanPhoto(row: Record<string, unknown>): boolean {
  return listingPhotoUrls(row).some((url) => {
    if (!/^https?:\/\//i.test(url)) return false;
    if (url.length < 24) return false;
    return !/(placeholder|no-?image|noimage|dummy|sample|default-image|lorem)/i.test(url);
  });
}

/** Requested deal type, normalized the same way the scorer normalizes listings. */
function requestedModeOf(input: BuyerDemandInput): 'sale' | 'rent' {
  if (input.mode === 'rent') return 'rent';
  if (input.mode === 'sale') return 'sale';
  return input.dealType === 'rent' ? 'rent' : 'sale';
}

/** The compounds the client asked for, lowercased and trimmed. */
function wantedCompounds(input: BuyerDemandInput): string[] {
  // The free-text field is a wish, not a compound. It only narrows the search
  // when it actually names a compound the registry knows; otherwise using it as
  // a compound filter returned zero units for a request that was perfectly
  // answerable ("ground floor with a private garden" -> 0 matches).
  const wish = (input.customCompound ?? '').trim();
  const wishIsCompound = wish.length > 0 && resolveCompoundTarget(wish) !== null;
  return [
    ...(input.compounds ?? []),
    ...(wishIsCompound ? [wish] : []),
    ...(input.zone ? input.zone.split(',').map((part) => part.trim()) : []),
  ]
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

/** Lowercased, punctuation-free, invisible-character-free compound text. */
export function cleanCompoundText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u200e\u200f\u202a-\u202e\u00a0\u200b]/g, ' ')
    .replace(/[()[\]{}"'.,/\\|_*#:;!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

interface ResolvedCompound {
  name: string;
  zone: string;
  aliases: string[];
}

let compoundIndex: Map<string, ResolvedCompound> | null = null;

/** Name and alias to canonical record, built once per process. */
function getCompoundIndex(): Map<string, ResolvedCompound> {
  if (compoundIndex) return compoundIndex;
  const index = new Map<string, ResolvedCompound>();
  for (const entry of COMPOUND_CATALOG) {
    const record: ResolvedCompound = {
      name: cleanCompoundText(entry.n),
      zone: cleanCompoundText(entry.z ?? ''),
      aliases: (entry.a ?? []).map(cleanCompoundText).filter(Boolean),
    };
    if (!record.name) continue;
    index.set(record.name, record);
    for (const alias of record.aliases) if (!index.has(alias)) index.set(alias, record);
  }
  compoundIndex = index;
  return index;
}

/** Canonical compound (name + zone) for a raw value, or null when unknown. */
export function resolveCompoundTarget(raw: string): ResolvedCompound | null {
  const key = cleanCompoundText(raw);
  if (!key) return null;
  const index = getCompoundIndex();
  const direct = index.get(key);
  if (direct) return direct;

  // Containment on a long enough key, so "el shorouk city phase 2" still lands.
  let best: ResolvedCompound | null = null;
  let bestLen = 0;
  for (const [candidate, record] of index) {
    if (candidate.length < 4) continue;
    if (key.includes(candidate) || candidate.includes(key)) {
      if (candidate.length > bestLen) {
        best = record;
        bestLen = candidate.length;
      }
    }
  }
  return best;
}

function buildTargetMatcher(raw: string) {
  const resolved = resolveCompoundTarget(raw);
  const cleaned = cleanCompoundText(raw);
  return {
    name: resolved?.name || cleaned,
    zone: resolved?.zone || '',
    aliases: resolved?.aliases ?? [],
  };
}

/** True when the requested name is a city/district, not a single compound. */
function isCityLevelTarget(target: { name: string; zone: string }): boolean {
  if (!target.name) return false;
  if (/\bcity\b/.test(target.name)) return true;
  return Boolean(target.zone) && target.name.includes(target.zone);
}

function sameZone(left: string, right: string): boolean {
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

/** True when the unit's own compound points at a different known compound. */
function resolvesToOtherCompound(
  listing: ResolvedCompound | null,
  target: { name: string },
): boolean {
  if (!listing) return false;
  return listing.name !== target.name;
}



/**
 * The candidate pool is built ONCE, for the request and every relaxation stage
 * it could reach.
 *
 * It used to be built per stage: the base window, then up to nine compound /
 * title / city probes for the request, then the same again for each of the
 * three relaxation stages. On a large compound that is two dozen listings
 * queries before matching even starts, and a live /request for Mivida died at
 * the Worker's subrequest limit with the lead unwritten. Matching must not
 * scale its query count with the number of stages, so every needle any stage
 * could ask for is collected up front and each one is asked exactly once.
 */
/**
 * Six probes, not twelve.
 *
 * The pool used to spend up to twelve database round trips before matching
 * started — compound name, zone and aliases against the compound, title and
 * city columns — and every one of them was paid before the request could
 * answer, even when the answer was "nothing matches". Six covers the two most
 * specific needles (the compound name, then its zone) across the same three
 * columns, which is what actually finds units in this table.
 *
 * The trade: alias-only matches no longer reach the pool from a probe. Aliases
 * still count inside the hard filter for whatever the pool did return, and the
 * newest 500 rows are always in the pool regardless. A compound whose stock is
 * old and whose units are filed under an alias rather than the name can come
 * back with fewer candidates than before.
 */
const MAX_POOL_QUERIES = 6;

/** Every (column, needle) pair any pass of this request could ask for. */
export function poolNeedles(inputs: BuyerDemandInput[]): Array<{ column: string; needle: string }> {
  const pairs: Array<{ column: string; needle: string }> = [];
  const seen = new Set<string>();
  const add = (column: string, needle: string) => {
    const key = `${column}::${needle.trim().toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ column, needle: needle.trim() });
  };
  for (const input of inputs) {
    for (const raw of wantedCompounds(input).slice(0, 2)) {
      const resolved = resolveCompoundTarget(raw);
      const needles = new Set<string>();
      const name = cleanCompoundText(raw);
      if (name.length >= 3) needles.add(name);
      if (resolved?.zone && resolved.zone.length >= 3) needles.add(resolved.zone);
      for (const alias of resolved?.aliases ?? []) if (alias.length >= 4) needles.add(alias);
      for (const needle of [...needles].slice(0, 3)) {
        add('compound', needle);
        add('title', needle);
        add('city', needle);
      }
    }
    // A relaxation stage can widen to the request's zone with no compounds at all.
    const zone = input.zone?.trim() ?? '';
    if (zone.length >= 3 && (input.compounds ?? []).length === 0) {
      add('compound', zone);
      add('title', zone);
      add('city', zone);
    }
  }
  return pairs.slice(0, MAX_POOL_QUERIES);
}

async function buildCandidatePool(input: BuyerDemandInput): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  const absorb = (found: unknown) => {
    if (!Array.isArray(found)) return;
    for (const row of found as Record<string, unknown>[]) {
      const key = extractUnitCode(row);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
  };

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
    absorb(listed);
  } catch {
    // A dead base window still leaves the targeted probes below.
  }

  // Newly harvested WhatsApp units always enter ranking when the window is full.
  if (rows.length >= 500) {
    try {
      absorb(
        await listRecords<Record<string, unknown>>('listings', {
          where: [
            { column: 'syncSource', op: 'eq', value: 'whatsapp-30d-harvest' },
            { column: 'publishToClient', op: 'eq', value: true },
          ],
          orderBy: { column: 'updatedAt', ascending: false },
          limit: 200,
        }),
      );
    } catch {
      // Best-effort secondary merge.
    }
  }

  // The probes are independent, so they run together. Sequentially they were
  // most of the request's wall time: each Supabase round trip costs roughly a
  // second from the Worker, and six of them in a row is six seconds before
  // matching starts.
  const stages = relaxationStages(input).map((stage) => stage.input);
  const probes = poolNeedles([input, ...stages]).map(({ column, needle }) =>
    listRecords<Record<string, unknown>>('listings', {
      where: [{ column, op: 'ilike', value: `%${needle}%` }],
      limit: 200,
    }).catch(() => [] as Record<string, unknown>[]),
  );
  for (const found of await Promise.all(probes)) absorb(found);

  return rows;
}

/** One matching pass: hard filter, rank, then drop units without a clean photo. */
function runMatchPass(
  rows: Record<string, unknown>[],
  passInput: BuyerDemandInput,
  maxMatches: number,
): {
  top: BuyerDemandTopMatch[];
  reasons: Record<string, number>;
  skippedNoPhoto: number;
  compliant: Record<string, unknown>[];
} {
  const filter = buildHardFilter(passInput);
  const reasons: Record<string, number> = {};
  const compliant = rows.filter((row) => {
    const verdict = filter(row);
    if (verdict.ok) return true;
    const key = verdict.reason ?? 'unknown';
    reasons[key] = (reasons[key] ?? 0) + 1;
    return false;
  });
  const ranked = compliant
    .map((row) => computeCandidateScore(row, passInput))
    .filter((item): item is { score: number; match: BuyerDemandTopMatch } => item !== null)
    .sort((a, b) => b.score - a.score);

  const seen = new Set<string>();
  const top: BuyerDemandTopMatch[] = [];
  let skippedNoPhoto = 0;
  for (const item of ranked) {
    if (seen.has(item.match.unitCode)) continue;
    seen.add(item.match.unitCode);
    const row = compliant.find((candidate) => extractUnitCode(candidate) === item.match.unitCode);
    if (!row || !hasCleanPhoto(row)) {
      skippedNoPhoto += 1;
      continue;
    }
    top.push(item.match);
    if (top.length >= maxMatches) break;
  }
  return { top, reasons, skippedNoPhoto, compliant };
}

/**
 * The relaxation ladder. Strict matching runs first and is the only thing that
 * runs when it succeeds. Only when it returns nothing does each stage run, in
 * this order, and every unit it returns carries the stage label so the client
 * and the staff can see it is not an exact match:
 *   1. bedrooms - 1
 *   2. budget + 25% (on top of stage 1)
 *   3. the same zone, dropping the compound requirement
 * At most these three, and never a fourth.
 */
export function relaxationStages(input: BuyerDemandInput): Array<{ label: string; input: BuyerDemandInput }> {
  const stages: Array<{ label: string; input: BuyerDemandInput }> = [];
  const bedrooms = typeof input.bedrooms === 'number' ? input.bedrooms : null;
  const budgetMax = typeof input.budgetMax === 'number' && input.budgetMax > 0 ? input.budgetMax : null;
  const zone =
    input.zone?.trim() ||
    (input.compounds ?? [])
      .map((raw) => resolveCompoundTarget(raw)?.zone ?? '')
      .find((value) => value.length > 0) ||
    '';

  if (bedrooms !== null && bedrooms > 1) {
    stages.push({
      label: `bedrooms ${bedrooms} -> ${bedrooms - 1}`,
      input: { ...input, bedrooms: bedrooms - 1 },
    });
  }
  if (budgetMax !== null) {
    stages.push({
      label: `budget +25% (up to ${Math.round(budgetMax * 1.25).toLocaleString()} EGP)`,
      input: {
        ...input,
        budgetMax: Math.round(budgetMax * 1.25),
        ...(bedrooms !== null && bedrooms > 1 ? { bedrooms: bedrooms - 1 } : {}),
      },
    });
  }
  if (zone) {
    stages.push({
      label: `same zone: ${zone}`,
      input: {
        ...input,
        compounds: [],
        customCompound: undefined,
        zone,
        ...(budgetMax !== null ? { budgetMax: Math.round(budgetMax * 1.25) } : {}),
        ...(bedrooms !== null && bedrooms > 1 ? { bedrooms: bedrooms - 1 } : {}),
      },
    });
  }
  return stages;
}

/**
 * Price sanity band, derived from the live publishable inventory rather than a
 * guessed number (measured 2026-12-14 over 3,872 priced units of
 * https://sierra-estates.net/api/inventory: 1,556 sale, 2,316 rent).
 *
 *   rent p50 60,000   rent p75 100,000   rent p90 220,000   rent p99 272,750,000
 *   sale p5 213,750   sale p10 750,000   sale p50 15,050,000
 *
 * The two distributions are polluted at their tails by mislabelled rows: sale
 * rows priced like a monthly rent (100,000 EGP "Townhouse in Eastown (SALE)")
 * and rent rows priced like a sale (1,700,000,000 EGP "Apartment for Rent").
 * So each mode is bounded by the other mode's 90th/10th percentile:
 * a sale must cost more than 90% of the rents, a rent must cost less than 90%
 * of the sales. At these thresholds 79 sale rows (5.1%) and 140 rent rows
 * (6.0%) are caught - 219 of 3,872 (5.7%).
 */
/** Bumped whenever the matching rules change, echoed on every response. */
export const MATCHER_VERSION = 'band+bedrooms+ladder/2026-12-14';

export const PRICE_BANDS = {
  /** A unit claiming sale below this is priced like a monthly rent. */
  saleFloor: 220_000,
  /** A unit claiming rent above this is priced like a sale. */
  rentCeiling: 750_000,
} as const;

/** True when the price does not fit the mode the unit claims. */
function priceFitsMode(mode: 'sale' | 'rent', price: number): boolean {
  if (mode === 'sale') return price >= PRICE_BANDS.saleFloor;
  return price <= PRICE_BANDS.rentCeiling;
}

/**
 * Hard gate: deal type, compound, budget and a real price. Returns the reason
 * so a filtered unit can be explained instead of vanishing.
 */
export function buildHardFilter(input: BuyerDemandInput) {
  const requestedMode = requestedModeOf(input);
  const targets = wantedCompounds(input);
  const targetMatchers = targets.map(buildTargetMatcher);
  const budgetMax = typeof input.budgetMax === 'number' && input.budgetMax > 0 ? input.budgetMax : null;
  const wantedBeds = typeof input.bedrooms === 'number' && input.bedrooms > 0 ? input.bedrooms : null;
  // A pass that names a compound is held to that compound; a pass that only
  // names a zone (the ladder's zone stage) may match on the zone.
  const compoundRequested =
    (input.compounds ?? []).some((c) => c.trim().length > 0) ||
    Boolean(input.customCompound?.trim());

  return (row: Record<string, unknown>): { ok: boolean; reason?: string } => {
    const listingMode = normalizeListingMode(row);
    if (listingMode && listingMode !== requestedMode) {
      return { ok: false, reason: `mode:${listingMode}` };
    }

    const price = extractNumeric(row.price ?? row.price_egp ?? row.asking_price);
    if (price === null || price <= 0) return { ok: false, reason: 'no_price' };
    if (budgetMax !== null && price > budgetMax * 1.15) return { ok: false, reason: 'over_budget' };
    // A unit whose price does not fit the mode it claims never reaches a client:
    // a 100,000 EGP "sale" is a monthly rent, a 1.7bn EGP "rent" is a sale.
    // normalizeListingMode returns '' when the row does not say, and '' ?? x
    // keeps the empty string: priceFitsMode('') then took the rent branch, so a
    // 60,000 EGP "sale" unit sailed past the sale floor. Fall back with ||.
    const claimedMode = listingMode || requestedMode;
    if (!priceFitsMode(claimedMode, price)) {
      return { ok: false, reason: claimedMode === 'rent' ? 'price_sale_shaped' : 'price_rent_shaped' };
    }

    // Bedrooms are part of what the client picked, so they filter and do not
    // merely score: a 5-bedroom request was coming back "exact" with 3-bedroom
    // units. The ladder's first stage lowers the request to bedrooms - 1, so a
    // relaxed pass still accepts one bedroom fewer, and labels it.
    if (wantedBeds !== null) {
      const beds = extractNumeric(row.bedrooms ?? row.beds ?? row.bed_rooms);
      if (beds !== null && beds > 0 && beds < wantedBeds) {
        return { ok: false, reason: 'fewer_bedrooms' };
      }
    }

    if (targetMatchers.length > 0) {
      // The catalog's compound field is free text: it carries listing titles,
      // misspellings, duplicate spellings and an invisible LRM character. A raw
      // string compare against the picker's name rejected 560 of 560 units for
      // a real El Shorouk request. So both sides are resolved through the
      // compound registry (name and aliases to canonical name + zone) before
      // anything is compared.
      const compoundRaw = cleanCompoundText(row.compound ?? row.compound_name ?? '');
      const zoneRaw = cleanCompoundText(
        row.zone ?? row.locationArea ?? row.location_area ?? row.location ?? row.city ?? row.area ?? '',
      );
      // The area signal often lives OUTSIDE the compound column: the published
      // Shorouk units carry compound "New Cairo" and say "in El Shorouk" in the
      // title. Rather than guess which key holds it (the table mixes camelCase
      // and snake_case across sources), scan every string value on the row.
      const rowText = cleanCompoundText(
        Object.values(row)
          .filter((value): value is string => typeof value === 'string')
          .join(' '),
      );
      const listing = resolveCompoundTarget(compoundRaw);

      // A COMPOUND REQUEST IS ABOUT A PLACE, NOT A POSTCODE.
      //
      // This used to accept any unit whose zone matched, so a request for
      // Stone Residence was answered with a unit whose compound is
      // "New Cairo (General)" — a city-level harvest bucket — and the strict
      // pass then labelled it exact. A district or city bucket is never the
      // compound the visitor picked. Only the compound itself, its registry
      // aliases, or text that names the compound can satisfy a compound
      // request; a widened search reaches the zone through the ladder's own
      // zone stage, which is labelled as relaxed.
      const hit = targetMatchers.some((target) => {
        if (listing && listing.name === target.name) return true;
        if (compoundRaw) {
          if (compoundRaw.includes(target.name) || target.name.includes(compoundRaw)) return true;
          if (target.aliases.some((alias) => compoundRaw.includes(alias))) return true;
        }

        // Fallbacks apply only to units whose compound value is junk or
        // generic, so a unit that names a DIFFERENT known compound can never
        // ride in on its area or its title.
        if (resolvesToOtherCompound(listing, target)) return false;

        // A zone-only pass (the ladder's own zone stage) may still match on the
        // zone: that pass is labelled relaxed, and it is not a compound claim.
        // A request that names a CITY rather than a compound ("El Shorouk
        // City") is also answered by the zone, because the zone is the thing
        // the visitor actually asked for.
        if (!compoundRequested || isCityLevelTarget(target)) {
          if (target.zone && zoneRaw && sameZone(zoneRaw, target.zone)) return true;
          if (target.zone && listing?.zone && listing.zone === target.zone) return true;
        }

        // The compound may only be named in the listing text (the published
        // El Shorouk units carry compound "New Cairo" and say "in El Shorouk"
        // in the title). That is evidence about the compound; the zone is not.
        if (rowText) {
          if (rowText.includes(target.name)) return true;
          if (target.aliases.some((alias) => alias.length >= 4 && rowText.includes(alias))) return true;
        }
        return false;
      });

      if (!hit) return { ok: false, reason: 'other_compound' };
    }

    return { ok: true };
  };
}

export async function processBuyerDemandRequest(
  input: BuyerDemandInput,
  options: { deferAlerts?: boolean } = {},
): Promise<BuyerDemandResult> {
  const candidateRows = await buildCandidatePool(input);

  const maxMatches = Math.min(8, Math.max(1, input.limit ?? 3));

  // HARD FILTERS BEFORE ANY RANKING.
  // Scoring alone let a Buy request in El Shorouk come back with an Eastown
  // rental: mode and compound were soft points, so a high tier score outranked
  // them. A unit that is the wrong deal type, in the wrong compound, above the
  // budget, or has no price is not a match at all, so it never reaches the
  // ranking and never reaches the owner's notification.
  // STRICT PASS FIRST. Nothing is relaxed while an exact match exists.
  const strictPass = runMatchPass(candidateRows, input, maxMatches);
  let topMatches: BuyerDemandTopMatch[] = strictPass.top;
  const rejectedByReason: Record<string, number> = strictPass.reasons;
  const rejectedForFilter = candidateRows.length - strictPass.compliant.length;
  let skippedNoPhoto = strictPass.skippedNoPhoto;

  // Only when strict returns nothing: relax in the fixed order below, one stage
  // at a time, and label every unit that comes back from a relaxed pass.
  const appliedRelaxations: string[] = [];
  if (topMatches.length === 0) {
    for (const stage of relaxationStages(input)) {
      // The pool already holds every area any stage can ask for
      // (buildCandidatePool), so a widening stage costs no further queries.
      const attempt = runMatchPass(candidateRows, stage.input, maxMatches);
      if (attempt.top.length > 0) {
        appliedRelaxations.push(stage.label);
        topMatches = attempt.top.map((match) => ({ ...match, relaxation: stage.label }));
        skippedNoPhoto = attempt.skippedNoPhoto;
        break;
      }
    }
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
  const whatsappOptIn = input.whatsappOptIn === true;
  // The consent also rides in notes, so the record says what the visitor chose
  // even on a database that has not had the opt-in migration applied yet.
  const notesWithConsent = [
    input.notes?.trim() || '',
    `[WhatsApp opt-in: ${whatsappOptIn ? 'yes' : 'no'}]`,
  ]
    .filter(Boolean)
    .join(' | ');
  const requestRow = {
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
      notes: notesWithConsent,
      source: 'website_request',
      createdAt,
  };
  // 1-3. THE REQUEST MUST LAND SOMEWHERE, AND THE CALLER MUST KNOW WHERE.
  //
  // These three writes used to sit in try/catch blocks that swallowed every
  // error, so a live request could return 201 with "Request received" while
  // nothing was written anywhere — the visitor believed they had asked and the
  // business never heard. A 201 now means at least one row exists; otherwise
  // the caller must not claim success.
  const persistence: PersistenceStatus = { stored: false, table: null, attempts: [] };

  const attemptInsert = async (
    table: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> => {
    try {
      const row = await insertRecord<{ id?: string; requestCode?: string }>(table, payload);
      persistence.attempts.push({ table, ok: true });
      if (!persistence.stored) {
        persistence.stored = true;
        persistence.table = table;
      }
      if (row?.requestCode) persistedRequestCode = row.requestCode;
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      persistence.attempts.push({ table, ok: false, error: message });
      logger.error(`[buyer-demand] ${table} insert failed for ${requestId}: ${message}`);
      return false;
    }
  };

  // client_requests is the canonical store. The opt-in columns may not be
  // deployed yet; the consent still rides in notes, so retry without them.
  const canonical = (async () => {
    const storedWithOptIn = await attemptInsert('client_requests', {
      ...requestRow,
      // Explicit snake_case column names. insertRecord() runs toColumns(),
      // which snake-cases every key: whatsappOptIn became whatsapp_opt_in, a
      // column that has never existed, so this insert failed with PGRST204
      // ("Could not find the 'whatsapp_opt_in' column of 'client_requests' in
      // the schema cache") on every request and only the fallback row landed.
      // Migration 067 created whatsapp_optin / whatsapp_optin_at.
      whatsapp_optin: whatsappOptIn,
      whatsapp_optin_at: whatsappOptIn ? createdAt : null,
    });
    if (!storedWithOptIn) await attemptInsert('client_requests', requestRow);
  })();

  // 2. Legacy public.inquiries projection (STRICTLY real columns on inquiries),
  // carrying optional listing_id (migration 20261211_063) with deploy-before-migration fallback.
  const inquiries = (async () => {
    const inquiryPayload: Record<string, unknown> = {
      id: requestId,
      ...(input.mode ? { mode: input.mode } : {}),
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
    };
    if (input.listingId?.trim()) inquiryPayload.listing_id = input.listingId.trim();
    const ok = await attemptInsert('inquiries', inquiryPayload);
    if (!ok && inquiryPayload.listing_id) {
      delete inquiryPayload.listing_id;
      await attemptInsert('inquiries', inquiryPayload);
    }
  })();

  // Admin CRM Leads board projection (public.leads).
  const leads = (async () => {
    const structuredSummary = [
      `[Intent: ${txType}]`,
      preferredZone ? `[Compound: ${preferredZone}]` : null,
      resolvedUnitType ? `[Unit: ${resolvedUnitType}]` : null,
      input.bedrooms != null ? `[Beds: ${input.bedrooms}]` : null,
      input.furnishing ? `[Furnishing: ${input.furnishing}]` : null,
      input.targetDate ? `[Start: ${input.targetDate}]` : null,
      input.durationMonths != null ? `[Duration: ${input.durationMonths} months]` : null,
      `[Budget: ${resolvedBudget}]`,
      matchedUnitCodes.length > 0 ? `[Matches: ${matchedUnitCodes.join(', ')}]` : null,
      input.notes?.trim() ? `[Notes: ${input.notes.trim()}]` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    await attemptInsert('leads', {
      fullName: input.name.trim(),
      phone: normalizedPhone,
      email: input.email?.trim() || null,
      channel: 'web',
      // No mode is invented here. A visitor who said "not sure" has no mode, and
      // a visitor who was never asked has no mode either; the difference is in
      // `requirement` and in the notes, not in a default that reads like an answer.
      ...(input.mode ? { mode: input.mode } : {}),
      ...(compoundList.length ? { targetCompound: compoundList[0] } : {}),
      ...(input.bedrooms != null ? { preferredBedrooms: input.bedrooms } : {}),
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
        durationMonths: input.durationMonths ?? null,
        compounds: compoundList,
        unitType: resolvedUnitType || null,
        bedrooms: input.bedrooms ?? null,
        budgetMax: input.budgetMax ?? null,
        requirement: input.requirement ?? null,
      },
      createdAt,
      updatedAt: createdAt,
    });
  })();

  await Promise.all([canonical, inquiries, leads]);

  if (!persistence.stored) {
    logger.error(
      `[buyer-demand] NOTHING STORED for ${requestId} (${persistence.attempts
        .map((a) => `${a.table}:${a.ok ? 'ok' : a.error}`)
        .join(' | ')})`,
    );
  }

  // 4. Google Sheets mirror — deferred with the alerts, see deliverOwnerAlerts.
  // It used to run here, before the response, and a Google Sheets round trip is
  // one of the slower things this route does.

  // 5-6. OWNER ALERTS RUN AFTER THE RESPONSE.
  //
  // They used to run before it, inside the request budget: matching 984
  // candidates and then a Telegram call and an email in the same invocation is
  // what pushed a live request over the Worker's limits. The route now hands
  // these to ctx.waitUntil, so a slow alert cannot cost the visitor their
  // confirmation and matching cannot starve the alert.
  // Did the answer actually come from the compound the visitor picked?
  const requestedCanonical = new Set(
    [...wantedCompounds(input)]
      .map((raw) => resolveCompoundTarget(raw)?.name ?? cleanCompoundText(raw))
      .filter(Boolean),
  );
  const compoundExact =
    requestedCanonical.size === 0 ||
    (topMatches.length > 0 &&
      topMatches.every((match) => {
        const canonical = resolveCompoundTarget(String(match.compound ?? ''))?.name;
        return Boolean(canonical && requestedCanonical.has(canonical));
      }));
  const zoneStage = appliedRelaxations.find((label) => label.startsWith('same zone:'));
  const compoundFallback =
    requestedCanonical.size > 0 && !compoundExact && zoneStage
      ? {
          requested: [...requestedCanonical],
          zone: zoneStage.slice('same zone:'.length).trim(),
        }
      : null;

  const alertPlan: AlertPlan = {
    input,
    requestCode: persistedRequestCode,
    topMatches,
    matchedUnitCodes,
    relaxations: appliedRelaxations,
    persistence,
    resolvedBudget,
    preferredZone,
    normalizedPhone,
    txType,
    resolvedUnitType,
  };
  let notification: import('@/lib/server/client-request-alert').AlertResult | null = null;
  let email: { ok: boolean; transport?: string; to?: string; error?: string } = {
    ok: false,
    error: options.deferAlerts ? 'deferred_to_waituntil' : 'not_attempted',
  };
  if (!options.deferAlerts) {
    const delivered = await deliverOwnerAlerts(alertPlan);
    notification = delivered.notification;
    email = delivered.email;
  }

  return {
    // A 201 is only honest when something was actually written.
    ok: persistence.stored,
    success: persistence.stored,
    persistence,
    ...(options.deferAlerts ? { alertPlan } : {}),
    id: persistedRequestCode,
    requestId: persistedRequestCode,
    requestCode: persistedRequestCode,
    matchedUnitCodes,
    topMatches,
    email,

    notification,
    matchFunnel: {
      candidates: candidateRows.length,
      rejectedByHardFilter: rejectedForFilter,
      rejectedByReason,
      relaxations: appliedRelaxations,
      matcherVersion: MATCHER_VERSION,
      unconfirmedBedrooms: topMatches.filter((match) => match.bedroomsUnconfirmed).length,
      matchStage:
        topMatches.length === 0
          ? 'none' // strict and every relaxation stage returned nothing
          : appliedRelaxations.length > 0
            ? 'relaxed'
            : 'strict',
      // "exact" means: these units came from the strict pass AND every one of
      // them is in the compound the visitor picked. A unit from a district
      // bucket is not an exact match of a compound request.
      exact:
        appliedRelaxations.length === 0 &&
        topMatches.length > 0 &&
        !topMatches.some((match) => match.bedroomsUnconfirmed) &&
        compoundExact,
      /** True when every returned unit resolves to a requested compound. */
      compoundExact,
      /**
       * Set when a compound request could not be served in that compound and
       * the answer came from the surrounding zone. The page says this in plain
       * language next to the results rather than labelling a zone unit exact.
       */
      compoundFallback: compoundFallback,
      rejectedNoPhoto: skippedNoPhoto,
      matched: matchedUnitCodes.length,
    },
  };
}

/** The owner's two alerts, run after the visitor already has their answer. */
export async function deliverOwnerAlerts(args: {
  input: BuyerDemandInput;
  requestCode: string;
  topMatches: BuyerDemandTopMatch[];
  matchedUnitCodes: string[];
  relaxations: string[];
  persistence: PersistenceStatus;
  resolvedBudget: string;
  preferredZone: string;
  normalizedPhone: string;
  txType: string;
  resolvedUnitType: string;
}): Promise<{
  notification: import('@/lib/server/client-request-alert').AlertResult | null;
  email: { ok: boolean; transport?: string; to?: string; error?: string };
}> {
  const {
    input,
    requestCode: persistedRequestCode,
    topMatches,
    matchedUnitCodes,
    relaxations: appliedRelaxations,
    persistence,
    resolvedBudget,
    preferredZone,
    normalizedPhone,
    txType,
    resolvedUnitType,
  } = args;

    // Sheet mirror first: it is the record staff work from, and it is exactly as
  // slow as the alerts it now travels with.
  try {
    await syncRequestToSheet({
      id: persistedRequestCode,
      type: 'buyer_demand',
      clientName: input.name.trim(),
      clientPhone: normalizedPhone,
      clientEmail: input.email?.trim() || '',
      mode: input.mode === 'rent' ? 'rent' : 'resale',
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
      createdAt: new Date().toISOString(),
      source: 'website_request',
    });
  } catch (err) {
    logger.warn('[buyer-demand] sheet mirror failed after response:', err);
  }

  // Owner alert: the client AND the units that genuinely fit, in one
    //    message, so he can act without opening the admin. Telegram to his own
    //    chat today; the WhatsApp lane is a switch that stays off until the
    //    gateway answers. The result is returned, never swallowed, so a silent
    //    failure is impossible.
    let notification: import('@/lib/server/client-request-alert').AlertResult | null = null;
    try {
      const { sendClientRequestAlert } = await import('@/lib/server/client-request-alert');
      notification = await sendClientRequestAlert(
        {
          requestCode: persistedRequestCode,
          name: input.name.trim(),
          phone: normalizedPhone,
          mode: input.mode ?? (input.dealType === 'rent' ? 'rent' : 'sale'),
          compound: preferredZone,
          bedrooms: input.bedrooms ?? null,
          budget: resolvedBudget,
          source: 'website_request',
          matchedUnitCodes,
          relaxations: appliedRelaxations,
          // A lead that reached the site and was not saved is an emergency,
          // not an arrival: the alert must never say a lead came in.
          persistenceFailed: !persistence.stored,
        },
        topMatches.map((match) => ({
          unitCode: match.unitCode,
          compound: match.compound,
          price: match.price,
          priceFormatted: match.priceFormatted,
          bedrooms: match.bedrooms,
          areaSqm: match.areaSqm,
          mode: match.mode,
          relaxation: match.relaxation,
          bedroomsUnconfirmed: match.bedroomsUnconfirmed,
        })),
      );
    } catch (err) {
      logger.warn('[buyer-demand] owner alert failed (non-fatal):', err);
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


  return { notification, email };
}
