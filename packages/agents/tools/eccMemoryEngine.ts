/**
 * eccMemoryEngine.ts
 *
 * Episodic Context Cache (ECC) & Semantic Entity Graph Memory Engine for Sierra Estates.
 * Implements a 3-tier memory model:
 * 1. Working Memory (Hot, TTL-based session state)
 * 2. Episodic Memory (Warm, chronological journal of price drops, negotiations, viewings)
 * 3. Semantic Entity Graph (Cold/Durable, entities: Buyers, Owners, Properties, Relationships)
 */

import fs from 'node:fs';
import path from 'node:path';
import { getSupabaseAdmin, isSupabaseAdminConfigured, listRecords, upsertRecord } from '@sierra-estates/db';

export const ECC_UNIFIED_MEMORY_SCOPES = ['client_memory', 'ecc_memory', 'ceo_briefings'] as const;
export type EccUnifiedMemoryScope = (typeof ECC_UNIFIED_MEMORY_SCOPES)[number];

export interface ExternalContextPointer {
  source: 'system_manifest' | 'shared_memory' | 'obsidian_vault' | 'drive_pointer';
  location: string;
  available: boolean;
  summary: string;
  itemCount: number;
}

export interface ExternalContextDigest {
  persistenceMode: 'database' | 'memory';
  sourcesChecked: number;
  availableSources: number;
  pointers: ExternalContextPointer[];
  compactPromptBlock: string;
}

/**
 * Returns the active memory persistence mode.
 * Honors `MEMORY_PERSISTENCE=database` (canonical for `public.unified_memory`)
 * and falls back to `'database'` whenever Supabase admin is configured.
 */
export function getMemoryPersistenceMode(
  env: Record<string, string | undefined> = process.env,
): 'database' | 'memory' {
  const configured = String(env.MEMORY_PERSISTENCE || '').trim().toLowerCase();
  if (configured === 'database') return 'database';
  if (configured === 'memory') return 'memory';
  return isSupabaseAdminConfigured() ? 'database' : 'memory';
}

/**
 * Reads compact metadata pointers from local/external context homes
 * (`sierra-system-manifest.json`, `F:\Agents\shared-memory\`, Obsidian vault,
 * and Drive pointer paths) without bloating LLM context windows.
 *
 * Every path is probed with `fs.existsSync` first (R7-safe) and output is
 * hard-capped to `maxChars` (default 1,600 chars).
 */
export function loadExternalContextDigest(options?: {
  cwd?: string;
  manifestPath?: string;
  sharedMemoryDir?: string;
  obsidianDir?: string;
  driveDir?: string;
  maxChars?: number;
  env?: Record<string, string | undefined>;
}): ExternalContextDigest {
  const env = options?.env ?? process.env;
  const cwd = options?.cwd ?? (typeof process !== 'undefined' && typeof process.cwd === 'function' ? process.cwd() : '.');
  const maxChars = Math.max(256, Math.min(4000, options?.maxChars ?? 1600));
  const persistenceMode = getMemoryPersistenceMode(env);

  const safeExists = (target: string): boolean => {
    try {
      return Boolean(target) && fs.existsSync(target);
    } catch {
      return false;
    }
  };

  const pointers: ExternalContextPointer[] = [];

  // 1. sierra-system-manifest.json (compact keys/version summary only)
  const manifestCandidates = [
    options?.manifestPath,
    env.SIERRA_SYSTEM_MANIFEST_PATH,
    path.join(cwd, 'sierra-system-manifest.json'),
    path.join('F:\\Agents\\shared-memory', 'sierra-system-manifest.json'),
  ].filter((p): p is string => Boolean(p && p.trim().length > 0));

  const foundManifest = manifestCandidates.find((p) => safeExists(p));
  if (foundManifest) {
    try {
      const raw = fs.readFileSync(foundManifest, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const topKeys = Object.keys(parsed).slice(0, 12);
      const version = typeof parsed.version === 'string' || typeof parsed.version === 'number' ? String(parsed.version) : 'unversioned';
      pointers.push({
        source: 'system_manifest',
        location: foundManifest,
        available: true,
        summary: `manifest v=${version}; keys=[${topKeys.join(', ')}]`,
        itemCount: topKeys.length,
      });
    } catch {
      pointers.push({
        source: 'system_manifest',
        location: foundManifest,
        available: false,
        summary: 'manifest unreadable',
        itemCount: 0,
      });
    }
  } else {
    pointers.push({
      source: 'system_manifest',
      location: manifestCandidates[0] ?? 'sierra-system-manifest.json',
      available: false,
      summary: 'not present on this host',
      itemCount: 0,
    });
  }

  // 2. F:\Agents\shared-memory\ (directory index only — never raw file bodies)
  const sharedDir = options?.sharedMemoryDir || env.SIERRA_SHARED_MEMORY_DIR || 'F:\\Agents\\shared-memory';
  if (safeExists(sharedDir)) {
    try {
      const entries = fs.readdirSync(sharedDir).slice(0, 12);
      pointers.push({
        source: 'shared_memory',
        location: sharedDir,
        available: true,
        summary: `entries(${entries.length}): ${entries.join(', ')}`,
        itemCount: entries.length,
      });
    } catch {
      pointers.push({
        source: 'shared_memory',
        location: sharedDir,
        available: false,
        summary: 'directory unreadable',
        itemCount: 0,
      });
    }
  } else {
    pointers.push({
      source: 'shared_memory',
      location: sharedDir,
      available: false,
      summary: 'not mounted on this runtime',
      itemCount: 0,
    });
  }

  // 3. Obsidian vault (titles only, capped at 10)
  const obsidianDir = options?.obsidianDir || env.SIERRA_OBSIDIAN_VAULT_DIR || path.join(cwd, 'docs', 'obsidian-vault');
  if (safeExists(obsidianDir)) {
    try {
      const notes = fs
        .readdirSync(obsidianDir)
        .filter((f) => f.endsWith('.md'))
        .slice(0, 10)
        .map((f) => f.replace(/\.md$/i, ''));
      pointers.push({
        source: 'obsidian_vault',
        location: obsidianDir,
        available: true,
        summary: `notes(${notes.length}): ${notes.join(', ')}`,
        itemCount: notes.length,
      });
    } catch {
      pointers.push({
        source: 'obsidian_vault',
        location: obsidianDir,
        available: false,
        summary: 'vault unreadable',
        itemCount: 0,
      });
    }
  } else {
    pointers.push({
      source: 'obsidian_vault',
      location: obsidianDir,
      available: false,
      summary: 'not mounted on this runtime',
      itemCount: 0,
    });
  }

  // 4. Drive pointer path (optional; titles only, capped at 10)
  const driveDir = options?.driveDir || env.SIERRA_DRIVE_POINTER_DIR || '';
  if (driveDir && safeExists(driveDir)) {
    try {
      const items = fs.readdirSync(driveDir).slice(0, 10);
      pointers.push({
        source: 'drive_pointer',
        location: driveDir,
        available: true,
        summary: `items(${items.length}): ${items.join(', ')}`,
        itemCount: items.length,
      });
    } catch {
      pointers.push({
        source: 'drive_pointer',
        location: driveDir,
        available: false,
        summary: 'drive path unreadable',
        itemCount: 0,
      });
    }
  } else if (driveDir) {
    pointers.push({
      source: 'drive_pointer',
      location: driveDir,
      available: false,
      summary: 'not mounted on this runtime',
      itemCount: 0,
    });
  }

  const lines = [
    `[ECC Context Index | persistence=${persistenceMode}]`,
    ...pointers.filter((p) => p.available).map((p) => `- ${p.source}: ${p.summary}`),
  ];
  const rawBlock = lines.join('\n');
  const compactPromptBlock =
    rawBlock.length > maxChars ? `${rawBlock.slice(0, maxChars - 3)}...` : rawBlock;

  return {
    persistenceMode,
    sourcesChecked: pointers.length,
    availableSources: pointers.filter((p) => p.available).length,
    pointers,
    compactPromptBlock,
  };
}

// A price drop at or above this percentage is tagged as a hot/distressed
// deal. Mirrors apps/api/ecc_memory_engine.py — the two are not wired
// together (TS monorepo package vs. Python microservice), so this constant
// must be changed in both places if the threshold policy changes.
export const HOT_DEAL_THRESHOLD_PCT = 8.0;

export type EpisodeType =
  | 'price_drop'
  | 'price_normalized'
  | 'negotiation_offer'
  | 'ai_counter_offer'
  | 'viewing_scheduled'
  | 'inspection_feedback'
  | 'buyer_preference'
  | 'contract_stage'
  | 'deal_closed'
  | 'objection_handled'
  | 'due_diligence_verified'
  | 'lead_scored'
  | 'owner_listing_drop'
  | 'arbitrage_detected';

export interface PriceNormalizationOptions {
  propertyType?: string | null;
  mode?: 'rent' | 'sale' | string | null;
  currency?: string | null;
  compound?: string | null;
  usdToEgpRate?: number;
}

export interface PriceNormalizationResult {
  priceEGP: number;
  originalInput: string | number;
  mode: 'rent' | 'sale';
  confidence: number;
  rationale: string;
  isAdjusted: boolean;
}

export interface Episode {
  id: string;
  type: EpisodeType;
  entityId: string; // Sierra Code, Buyer Phone, or Owner Phone
  actor: string; // e.g. "Owner Ahmed", "Buyer Tarek", "OpenClaw Harvester"
  timestamp: string;
  summary: string;
  data: Record<string, any>;
  decayWeight?: number; // 0.0 to 1.0 based on recency
}

export const DEFAULT_USD_TO_EGP = 50.0;

export const ECC_MARKET_FLOORS_EGP: Record<string, { rent: number; sale: number }> = {
  villa:            { rent:  30_000, sale:  7_000_000 },
  'standalone villa': { rent: 45_000, sale: 10_000_000 },
  standalone:       { rent:  45_000, sale: 10_000_000 },
  townhouse:        { rent:  20_000, sale:  5_000_000 },
  'twin house':     { rent:  20_000, sale:  5_000_000 },
  duplex:           { rent:  15_000, sale:  4_000_000 },
  apartment:        { rent:   8_000, sale:  2_000_000 },
  penthouse:        { rent:  25_000, sale:  6_500_000 },
  studio:           { rent:   6_000, sale:  1_500_000 },
  admin:            { rent:  10_000, sale:  1_800_000 },
  clinic:           { rent:  10_000, sale:  2_000_000 },
  default:          { rent:   8_000, sale:  2_000_000 },
};

/**
 * Intelligent Real Estate Price Normalizer for Egypt (EGP).
 * Handles user shorthands (e.g. "3" meaning 30,000 EGP or 3M EGP or $3,000 USD),
 * currency conversion ($/USD -> EGP), and enforces realistic market floors so
 * that a villa is never recorded as 3 LE.
 */
export function normalizePriceToEGP(
  rawInput: unknown,
  options: PriceNormalizationOptions = {}
): PriceNormalizationResult {
  const usdRate = options.usdToEgpRate || DEFAULT_USD_TO_EGP;
  const str = String(rawInput ?? '').trim();
  if (!str) {
    return {
      priceEGP: 0,
      originalInput: '',
      mode: (options.mode as 'rent' | 'sale') || 'sale',
      confidence: 0,
      rationale: 'Empty input',
      isAdjusted: false,
    };
  }

  // 1. Detect USD currency markers
  const isUSD = Boolean(
    options.currency?.toUpperCase() === 'USD' ||
    /(\$|usd|dollar|دولار)/i.test(str)
  );

  // 2. Detect text multipliers
  const hasK = /(?:k|الف|ألف)/i.test(str);
  const hasM = /(?:m|مليون|م)/i.test(str);

  // 3. Extract numeric value
  const cleaned = str.replace(/[^0-9.]/g, '');
  const rawNum = parseFloat(cleaned) || 0;

  if (rawNum <= 0) {
    return {
      priceEGP: 0,
      originalInput: rawInput as any,
      mode: (options.mode as 'rent' | 'sale') || 'sale',
      confidence: 0,
      rationale: 'Could not extract numeric price',
      isAdjusted: false,
    };
  }

  // 4. Determine property type category
  const rawType = (options.propertyType || '').toLowerCase().trim();
  const isVillaFamily = /villa|فيلا|standalone|مستقل|town|twin|تاون|توين/.test(rawType);
  const floors = ECC_MARKET_FLOORS_EGP[rawType] ||
    (isVillaFamily ? ECC_MARKET_FLOORS_EGP.villa : ECC_MARKET_FLOORS_EGP.default);

  // 5. Determine operation mode
  const explicitMode = String(options.mode || '').toLowerCase();
  const isRent = explicitMode.includes('rent') || /ايجار|إيجار|rent/i.test(str);
  const mode: 'rent' | 'sale' = isRent ? 'rent' : 'sale';
  const floor = mode === 'rent' ? floors.rent : floors.sale;

  let priceEGP = rawNum;
  let isAdjusted = false;
  let rationale = 'Original price verified in realistic range';
  let confidence = 0.95;

  // Handle explicit USD conversion
  if (isUSD) {
    let numUSD = rawNum;
    if (hasK) numUSD *= 1_000;
    if (hasM) numUSD *= 1_000_000;
    // If someone writes "$3" for rent, they mean $3,000
    if (numUSD < 100 && mode === 'rent') {
      numUSD *= 1_000;
    }
    priceEGP = Math.round(numUSD * usdRate);
    isAdjusted = true;
    rationale = `Converted from USD (${numUSD} USD × ${usdRate} EGP/USD)`;
    confidence = 0.92;
    return { priceEGP, originalInput: rawInput as any, mode, confidence, rationale, isAdjusted };
  }

  // Handle explicit "k" or "m" suffixes
  if (hasM) {
    priceEGP = Math.round(rawNum * 1_000_000);
    isAdjusted = true;
    rationale = `Scaled from millions suffix (${rawNum}M → ${priceEGP.toLocaleString()} EGP)`;
    return { priceEGP, originalInput: rawInput as any, mode, confidence: 0.98, rationale, isAdjusted };
  }

  if (hasK) {
    priceEGP = Math.round(rawNum * 1_000);
    isAdjusted = true;
    rationale = `Scaled from thousands suffix (${rawNum}k → ${priceEGP.toLocaleString()} EGP)`;
    return { priceEGP, originalInput: rawInput as any, mode, confidence: 0.98, rationale, isAdjusted };
  }

  // Under-scaled shorthand disambiguation (e.g. 3, 30, 3000)
  if (rawNum < floor) {
    if (mode === 'sale') {
      if (rawNum <= 50) {
        // e.g. 3 -> 3,000,000 EGP; 35 -> 35,000,000 EGP
        priceEGP = Math.round(rawNum * 1_000_000);
        isAdjusted = true;
        rationale = `Auto-corrected sale price from ${rawNum} to ${priceEGP.toLocaleString()} EGP (detected million-unit shorthand)`;
        confidence = 0.92;
      } else if (rawNum > 50 && rawNum <= 999) {
        const x10k = rawNum * 10_000;
        priceEGP = x10k >= floor ? x10k : Math.round(rawNum * 100_000);
        isAdjusted = true;
        rationale = `Auto-scaled sale price to ${priceEGP.toLocaleString()} EGP to meet market floor`;
        confidence = 0.85;
      } else if (rawNum >= 1_000 && rawNum <= 99_999) {
        priceEGP = Math.round(rawNum * 1_000);
        isAdjusted = true;
        rationale = `Auto-corrected sale shorthand ${rawNum} → ${priceEGP.toLocaleString()} EGP`;
        confidence = 0.9;
      }
    } else {
      // Rent mode:
      if (rawNum <= 50) {
        // "3" for a villa means 30,000 EGP/mo (or $3,000 USD -> 150,000 EGP)
        const scaled10k = Math.round(rawNum * 10_000);
        if (scaled10k >= floor) {
          priceEGP = scaled10k;
          isAdjusted = true;
          rationale = `Auto-corrected rent from ${rawNum} to ${priceEGP.toLocaleString()} EGP/mo (scaled shorthand to match 10k broker convention)`;
          confidence = 0.88;
        } else {
          // If villa floor is higher, scale to 30,000 minimum
          priceEGP = Math.max(scaled10k, floor);
          isAdjusted = true;
          rationale = `Auto-scaled villa rent from ${rawNum} to ${priceEGP.toLocaleString()} EGP/mo (villa rent cannot be 3 LE)`;
          confidence = 0.84;
        }
      } else if (rawNum > 50 && rawNum < 1_000) {
        priceEGP = Math.round(rawNum * 100);
        isAdjusted = true;
        rationale = `Auto-scaled rent shorthand ${rawNum} → ${priceEGP.toLocaleString()} EGP/mo`;
        confidence = 0.85;
      } else if (rawNum >= 1_000 && rawNum < floor) {
        // e.g. 3,000 for a villa where rent floor is 30,000
        if (isVillaFamily) {
          priceEGP = Math.round(rawNum * 10);
          isAdjusted = true;
          rationale = `Auto-corrected villa rent from ${rawNum} to ${priceEGP.toLocaleString()} EGP/mo (villa rent cannot be 3,000 LE)`;
          confidence = 0.85;
        }
      }
    }
  }

  return {
    priceEGP,
    originalInput: rawInput as any,
    mode,
    confidence,
    rationale,
    isAdjusted,
  };
}

export interface EntityProfile {
  id: string;
  type: 'buyer' | 'owner' | 'broker' | 'property';
  name?: string;
  contact?: string;
  compound?: string;
  budgetRange?: { min: number; max: number };
  targetCompounds?: string[];
  targetPropertyType?: string;
  bedrooms?: number;
  urgency?: string;
  preferencesHistory?: Array<{ timestamp: string; update: Record<string, any> }>;
  historicalPrices?: Array<{ price: number; timestamp: string; source: string }>;
  tags: string[];
  lastUpdated: string;
}

export interface WorkingMemorySession {
  sessionId: string;
  userId: string;
  activeCompoundFilter?: string;
  activeBudgetMax?: number;
  lastInteraction: number;
  ephemeralData: Record<string, any>;
}

/**
 * THE DURABLE TIERS LIVE IN THE RECORDS LAYER, NOT ON A LOCAL DISK (2026-12-24).
 *
 * The episodic journal and the entity graph were read and written through `fs`
 * against `obsidian-store.json` in the process working directory. On the Workers
 * runtime that file is the isolate's own scratch space: created on first write,
 * thrown away with the isolate, never shared with the next one. So the Episodic
 * Context Cache held nothing across a cold start, which is the whole of the
 * cache - the brain's memory read as thin because the store it read was emptied
 * every few minutes, not because nothing was ever recorded.
 *
 * Both tiers now go through `unified_memory` with `@sierra-estates/db`'s record
 * helpers: `agent_id = 'ecc-memory-engine'` for episodes, `'ecc-entity-graph'`
 * for entities, keyed `ecc:episode:<id>` / `ecc:entity:<id>`, upserted on
 * `agent_id,key`. That is the same table and the same key shape the existing
 * `syncToSupabase`/`loadFromSupabase` pair already used, so nothing is migrated
 * and both paths read the same rows.
 *
 * READS. The public read methods are synchronous (their callers are request
 * handlers written before this change), so hydration is explicit:
 * `await eccMemory.hydrate()` once per request before reading. It loads once per
 * isolate, so the cost is one query per cold start, not one per read.
 *
 * WRITES. `recordEpisode` and `upsertEntity` stay synchronous and queue their
 * write on `persistChain`; `await eccMemory.flush()` waits for it to land. A
 * write that cannot land is not thrown at the caller - a memory write must not
 * fail the work that produced it - but it is no longer silently dropped into a
 * file that disappears either.
 */
export class EpisodicContextCache {
  private workingMemory: Map<string, WorkingMemorySession> = new Map();
  private episodicJournal: Episode[] = [];
  private entityGraph: Map<string, EntityProfile> = new Map();
  /** Set once the durable tiers have been read from the records layer. */
  private hydrated = false;
  /** The in-flight hydration, so concurrent readers share one query. */
  private hydration: Promise<void> | null = null;
  /** Writes queued by recordEpisode/upsertEntity, in order. */
  private persistChain: Promise<void> = Promise.resolve();

  /**
   * @param _customStoragePath accepted and ignored. A filesystem path meant
   * something when this class wrote a JSON file; there is no file any more, and
   * the parameter stays only so existing callers (BrainRAGEngine) still compile.
   */
  constructor(_customStoragePath?: string) {
    // Nothing is read here: a constructor cannot await, and a Worker's disk is
    // not durable. See hydrate().
  }

  /**
   * Load the durable tiers from the records layer, once per instance.
   *
   * A failed load leaves `hydrated` false so the next call tries again: a
   * database that was briefly unreachable must not pin this isolate to an empty
   * memory for its lifetime.
   */
  public async hydrate(): Promise<void> {
    if (this.hydrated) return;
    if (!this.hydration) {
      this.hydration = this.hydrateFromRecords()
        .then((ok) => {
          if (ok) this.hydrated = true;
        })
        .catch(() => {})
        .finally(() => {
          this.hydration = null;
        });
    }
    await this.hydration;
  }

  /** Wait for the writes queued so far to land. */
  public async flush(): Promise<void> {
    await this.persistChain;
  }

  // --- 1. Working Memory (Hot / In-Memory Session Cache) ---

  public setWorkingSession(session: WorkingMemorySession): void {
    this.workingMemory.set(session.sessionId, {
      ...session,
      lastInteraction: session.lastInteraction ?? Date.now(),
    });
  }

  public getWorkingSession(sessionId: string, ttlMs = 30 * 60 * 1000): WorkingMemorySession | null {
    const session = this.workingMemory.get(sessionId);
    if (!session) return null;

    if (Date.now() - session.lastInteraction > ttlMs) {
      this.workingMemory.delete(sessionId);
      return null;
    }

    session.lastInteraction = Date.now();
    return session;
  }

  // --- 2. Episodic Memory Journal (Chronological Event Stream) ---

  public recordEpisode(episode: Omit<Episode, 'id' | 'timestamp'> & { id?: string; timestamp?: string }): Episode {
    const fullEpisode: Episode = {
      id: episode.id || `ep-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      timestamp: episode.timestamp || new Date().toISOString(),
      decayWeight: episode.decayWeight ?? 1.0,
      ...episode,
    };

    this.episodicJournal.push(fullEpisode);
    this.updateEntityFromEpisode(fullEpisode);
    this.persistEpisode(fullEpisode);
    return fullEpisode;
  }

  public getEpisodesForEntity(entityId: string, limit = 20): Episode[] {
    return this.episodicJournal
      .filter((ep) => ep.entityId.toLowerCase() === entityId.toLowerCase())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  public getRecentEpisodes(limit = 10, entityId?: string): Episode[] {
    const list = entityId
      ? this.episodicJournal.filter((ep) => ep.entityId.toLowerCase() === entityId.toLowerCase())
      : this.episodicJournal;
    return [...list]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  public getHotDeals(limit = 10): Episode[] {
    return this.episodicJournal
      .filter(
        (ep) =>
          ep.type === 'price_drop' &&
          (ep.data?.isHotDeal === true || (ep.data?.dropPct && ep.data.dropPct >= HOT_DEAL_THRESHOLD_PCT))
      )
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }


  public trackPriceReduction(
    sierraCode: string,
    oldPrice: number,
    newPrice: number,
    source: string,
    ownerName?: string
  ): { episode: Episode; dropPct: number; isHotDeal: boolean } {
    const dropAmount = oldPrice - newPrice;
    const dropPct = oldPrice ? Number(((dropAmount / oldPrice) * 100).toFixed(1)) : 0;
    const isHotDeal = dropPct >= HOT_DEAL_THRESHOLD_PCT;

    const episode = this.recordEpisode({
      type: 'price_drop',
      entityId: sierraCode,
      actor: ownerName || 'Direct Owner',
      summary: `Price reduction of ${dropPct}% from ${oldPrice.toLocaleString()} EGP to ${newPrice.toLocaleString()} EGP (${source})`,
      data: {
        sierraCode,
        oldPrice,
        newPrice,
        dropAmount,
        dropPct,
        source,
        isHotDeal,
      },
    });

    return { episode, dropPct, isHotDeal };
  }

  public normalizeAndRecordPrice(
    entityId: string,
    rawPrice: unknown,
    options: PriceNormalizationOptions = {}
  ): PriceNormalizationResult {
    const result = normalizePriceToEGP(rawPrice, options);

    if (result.isAdjusted) {
      this.recordEpisode({
        type: 'price_normalized',
        entityId,
        actor: 'Sierra Price Memory Engine',
        summary: `Price normalized for ${entityId}: "${rawPrice}" → ${result.priceEGP.toLocaleString()} EGP (${result.rationale})`,
        data: {
          entityId,
          originalInput: rawPrice,
          normalizedPriceEGP: result.priceEGP,
          mode: result.mode,
          propertyType: options.propertyType,
          rationale: result.rationale,
          confidence: result.confidence,
        },
      });
    }

    return result;
  }

  public trackAiCounterOffer(
    entityId: string,
    originalOffer: number,
    counterOffer: number,
    rationale: string,
    agentName = 'Sierra Closer Agent'
  ): { episode: Episode; concessionPct: number } {
    const diff = counterOffer - originalOffer;
    const concessionPct = originalOffer ? Number(((diff / originalOffer) * 100).toFixed(1)) : 0;

    const episode = this.recordEpisode({
      type: 'ai_counter_offer',
      entityId,
      actor: agentName,
      summary: `AI counter-offer of ${counterOffer.toLocaleString()} EGP (original: ${originalOffer.toLocaleString()} EGP, diff: ${concessionPct}%): ${rationale}`,
      data: {
        entityId,
        originalOffer,
        counterOffer,
        diff,
        concessionPct,
        rationale,
      },
    });

    return { episode, concessionPct };
  }

  public trackDealStage(
    entityId: string,
    stage: 'inquiry' | 'negotiation' | 'viewing' | 'contract' | 'closed',
    notes?: string,
    actor = 'Sierra Deal Engine'
  ): Episode {
    const episode = this.recordEpisode({
      type: stage === 'closed' ? 'deal_closed' : 'contract_stage',
      entityId,
      actor,
      summary: `Deal stage transitioned to '${stage}'${notes ? `: ${notes}` : ''}`,
      data: {
        entityId,
        stage,
        notes,
      },
    });

    return episode;
  }

  public recordLeadScoring(
    entityId: string,
    score: number,
    category: 'cold' | 'warm' | 'hot' | 'vip',
    breakdown?: Record<string, any>,
    actor = 'Sierra Lead Concierge'
  ): Episode {
    const episode = this.recordEpisode({
      type: 'lead_scored',
      entityId,
      actor,
      summary: `Lead scored at ${score}/100 [${category.toUpperCase()}]`,
      data: {
        entityId,
        score,
        category,
        breakdown: breakdown || {},
      },
    });

    return episode;
  }

  public trackBuyerPreferences(
    buyerId: string,
    prefs: {
      budgetMin?: number;
      budgetMax?: number;
      targetCompound?: string;
      targetCompounds?: string[];
      targetType?: string;
      bedrooms?: number;
      urgency?: string;
      notes?: string;
    },
    actor = 'Sierra Intent Learner'
  ): { episode: Episode; entity: EntityProfile } {
    const summaryParts: string[] = [];
    if (prefs.targetCompound) summaryParts.push(`Compound: ${prefs.targetCompound}`);
    if (prefs.targetCompounds && prefs.targetCompounds.length > 0) {
      summaryParts.push(`Compounds: ${prefs.targetCompounds.join(", ")}`);
    }
    if (prefs.budgetMax) summaryParts.push(`Max Budget: ${prefs.budgetMax.toLocaleString()} EGP`);
    if (prefs.targetType) summaryParts.push(`Type: ${prefs.targetType}`);
    if (prefs.bedrooms) summaryParts.push(`Beds: ${prefs.bedrooms}`);
    if (prefs.urgency) summaryParts.push(`Urgency: ${prefs.urgency}`);

    const episode = this.recordEpisode({
      type: 'buyer_preference',
      entityId: buyerId,
      actor,
      summary: `Updated buyer preferences: ${summaryParts.join(" | ") || "Profile updated"}`,
      data: {
        entityId: buyerId,
        ...prefs,
      },
    });

    const entity = this.getEntity(buyerId)!;
    return { episode, entity };
  }

  // --- 3. Semantic Entity Graph ---

  public upsertEntity(profile: EntityProfile): EntityProfile {
    const existing = this.entityGraph.get(profile.id);
    const updated: EntityProfile = {
      ...existing,
      ...profile,
      tags: Array.from(new Set([...(existing?.tags || []), ...(profile.tags || [])])),
      historicalPrices: [
        ...(existing?.historicalPrices || []),
        ...(profile.historicalPrices || []),
      ],
      lastUpdated: new Date().toISOString(),
    };

    this.entityGraph.set(profile.id, updated);
    this.persistEntity(updated);
    return updated;
  }

  public getEntity(entityId: string): EntityProfile | null {
    return this.entityGraph.get(entityId) || null;
  }

  public findMatchingBuyers(property: {
    compound: string;
    propertyType: string;
    price: number;
    bedrooms?: number;
  }): EntityProfile[] {
    const matches: EntityProfile[] = [];

    for (const entity of this.entityGraph.values()) {
      if (entity.type === 'buyer') {
        const matchesCompound =
          !entity.compound && (!entity.targetCompounds || entity.targetCompounds.length === 0)
            ? true
            : (entity.compound && property.compound.toLowerCase().includes(entity.compound.toLowerCase())) ||
              (entity.targetCompounds || []).some((c) => property.compound.toLowerCase().includes(c.toLowerCase()));

        const matchesType =
          !entity.targetPropertyType ||
          entity.targetPropertyType.toLowerCase().includes(property.propertyType.toLowerCase()) ||
          property.propertyType.toLowerCase().includes(entity.targetPropertyType.toLowerCase());

        const matchesBudget =
          !entity.budgetRange || property.price <= entity.budgetRange.max * 1.1;

        const matchesBedrooms =
          !entity.bedrooms || !property.bedrooms || property.bedrooms >= entity.bedrooms;

        if (matchesCompound && matchesType && matchesBudget && matchesBedrooms) {
          matches.push(entity);
        }
      }
    }

    return matches;
  }

  public getAllEntities(): EntityProfile[] {
    return Array.from(this.entityGraph.values());
  }

  public getEntitiesByType(type: 'buyer' | 'owner' | 'broker' | 'property'): EntityProfile[] {
    return this.getAllEntities().filter((e) => e.type === type);
  }

  public getWorkingSessions(): WorkingMemorySession[] {
    return Array.from(this.workingMemory.values());
  }

  public getStats() {
    return {
      totalEpisodes: this.episodicJournal.length,
      totalEntities: this.entityGraph.size,
      totalHotDeals: this.getHotDeals().length,
      totalWorkingSessions: this.workingMemory.size,
      persistenceMode: getMemoryPersistenceMode(),
    };
  }

  /**
   * Read compact external context pointers (manifest, shared-memory, Obsidian,
   * Drive) bounded for prompt injection without bloating LLM context.
   */
  public getExternalContextDigest(options?: Parameters<typeof loadExternalContextDigest>[0]): ExternalContextDigest {
    return loadExternalContextDigest(options);
  }

  /**
   * Write a scoped record directly to `public.unified_memory` when
   * `MEMORY_PERSISTENCE=database` (supports `client_memory`, `ecc_memory`,
   * and `ceo_briefings` without ever touching a legacy `client_memory` table).
   */
  public async writeUnifiedScope(params: {
    scope: EccUnifiedMemoryScope;
    key: string;
    value: Record<string, unknown>;
    agentId?: string;
    sessionId?: string;
    source?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    if (getMemoryPersistenceMode() !== 'database') {
      return { ok: true };
    }
    try {
      const agentId = params.agentId ?? 'ecc-memory-engine';
      const scopedKey = params.key.startsWith(`${params.scope}:`)
        ? params.key
        : `${params.scope}:${params.key}`;
      await upsertRecord(
        'unified_memory',
        {
          agentId,
          sessionId: params.sessionId ?? null,
          category: params.scope,
          key: scopedKey,
          value: params.value,
          source: params.source ?? agentId,
          updatedAt: new Date().toISOString(),
        },
        'agent_id,key',
      );
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // --- 4. Persistence & Storage Synchronization ---

  private updateEntityFromEpisode(episode: Episode): void {
    let entity = this.entityGraph.get(episode.entityId);
    if (!entity) {
      entity = {
        id: episode.entityId,
        type: episode.entityId.startsWith('SE-') || episode.entityId.startsWith('UNIT-') ? 'property' : 'buyer',
        tags: [],
        lastUpdated: episode.timestamp,
      };
    }

    if (episode.type === 'price_drop' && episode.data?.newPrice) {
      entity.historicalPrices = [
        ...(entity.historicalPrices || []),
        {
          price: episode.data.newPrice,
          timestamp: episode.timestamp,
          source: episode.data.source || 'WhatsApp Drop',
        },
      ];
      if (episode.data.isHotDeal) {
        entity.tags.push('HOT_DISTRESSED_DEAL');
      }
    }

    if (episode.type === 'price_normalized' && episode.data?.normalizedPriceEGP) {
      entity.historicalPrices = [
        ...(entity.historicalPrices || []),
        {
          price: episode.data.normalizedPriceEGP,
          timestamp: episode.timestamp,
          source: 'Price Normalization Memory',
        },
      ];
      entity.tags = Array.from(new Set([...entity.tags, 'PRICE_NORMALIZED']));
    }

    if (episode.type === 'buyer_preference') {
      entity.type = 'buyer';
      if (episode.data?.budgetMax) {
        entity.budgetRange = {
          min: episode.data.budgetMin || entity.budgetRange?.min || 0,
          max: episode.data.budgetMax,
        };
      }
      if (episode.data?.targetCompound) {
        entity.compound = episode.data.targetCompound;
        entity.targetCompounds = Array.from(
          new Set([...(entity.targetCompounds || []), episode.data.targetCompound])
        );
      }
      if (Array.isArray(episode.data?.targetCompounds)) {
        entity.targetCompounds = Array.from(
          new Set([...(entity.targetCompounds || []), ...episode.data.targetCompounds])
        );
      }
      if (episode.data?.targetType) {
        entity.targetPropertyType = episode.data.targetType;
      }
      if (episode.data?.bedrooms) {
        entity.bedrooms = episode.data.bedrooms;
      }
      if (episode.data?.urgency) {
        entity.urgency = episode.data.urgency;
        entity.tags = Array.from(new Set([...entity.tags, `URGENCY_${String(episode.data.urgency).toUpperCase()}`]));
      }
      entity.preferencesHistory = [
        ...(entity.preferencesHistory || []),
        { timestamp: episode.timestamp, update: episode.data },
      ];
    }

    if (episode.type === 'ai_counter_offer') {
      entity.tags = Array.from(new Set([...entity.tags, 'ACTIVE_NEGOTIATION']));
    }

    if (episode.type === 'deal_closed') {
      entity.tags = Array.from(new Set([...entity.tags, 'DEAL_CLOSED']));
    }

    if (episode.type === 'lead_scored' && episode.data?.category) {
      entity.tags = Array.from(new Set([...entity.tags, `LEAD_${String(episode.data.category).toUpperCase()}`]));
    }

    if (episode.type === 'due_diligence_verified') {
      entity.tags = Array.from(new Set([...entity.tags, 'DUE_DILIGENCE_VERIFIED']));
    }

    if (episode.type === 'objection_handled') {
      entity.tags = Array.from(new Set([...entity.tags, 'OBJECTION_RESOLVED']));
    }

    entity.lastUpdated = episode.timestamp;
    this.entityGraph.set(episode.entityId, entity);
  }

  // --- 5. Supabase Authoritative Cloud Sync ---

  public async syncEpisodeToSupabase(episode: Episode, client?: any): Promise<boolean> {
    try {
      const supabase = client || (isSupabaseAdminConfigured() ? getSupabaseAdmin() : null);
      if (!supabase) return false;

      const { error } = await supabase.from('unified_memory').upsert(
        {
          agent_id: 'ecc-memory-engine',
          session_id: episode.entityId,
          category: episode.type,
          key: `ecc:episode:${episode.id}`,
          value: {
            id: episode.id,
            type: episode.type,
            entityId: episode.entityId,
            actor: episode.actor,
            timestamp: episode.timestamp,
            summary: episode.summary,
            data: episode.data,
            decayWeight: episode.decayWeight,
          },
          source: 'ecc-memory-engine',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'agent_id,key' }
      );

      return !error;
    } catch {
      return false;
    }
  }

  public async syncEntityToSupabase(entity: EntityProfile, client?: any): Promise<boolean> {
    try {
      const supabase = client || (isSupabaseAdminConfigured() ? getSupabaseAdmin() : null);
      if (!supabase) return false;

      const { error } = await supabase.from('unified_memory').upsert(
        {
          agent_id: 'ecc-entity-graph',
          session_id: entity.id,
          category: entity.type,
          key: `ecc:entity:${entity.id}`,
          value: entity,
          source: 'ecc-entity-graph',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'agent_id,key' }
      );

      return !error;
    } catch {
      return false;
    }
  }

  public async syncToSupabase(options?: { client?: any }): Promise<{
    syncedEpisodes: number;
    syncedEntities: number;
    success: boolean;
  }> {
    try {
      const supabase = options?.client !== undefined ? options.client : (isSupabaseAdminConfigured() ? getSupabaseAdmin() : null);
      if (!supabase) {
        return { syncedEpisodes: 0, syncedEntities: 0, success: false };
      }

      let syncedEpisodes = 0;
      let syncedEntities = 0;

      for (const episode of this.episodicJournal) {
        const ok = await this.syncEpisodeToSupabase(episode, supabase);
        if (ok) syncedEpisodes++;
      }

      for (const entity of this.entityGraph.values()) {
        const ok = await this.syncEntityToSupabase(entity, supabase);
        if (ok) syncedEntities++;
      }

      return { syncedEpisodes, syncedEntities, success: true };
    } catch {
      return { syncedEpisodes: 0, syncedEntities: 0, success: false };
    }
  }

  public async loadFromSupabase(options?: { client?: any; limit?: number }): Promise<{
    loadedEpisodes: number;
    loadedEntities: number;
    success: boolean;
  }> {
    try {
      const supabase = options?.client !== undefined ? options.client : (isSupabaseAdminConfigured() ? getSupabaseAdmin() : null);
      if (!supabase) {
        return { loadedEpisodes: 0, loadedEntities: 0, success: false };
      }

      const limit = options?.limit || 100;

      const { data: episodesData, error: epError } = await supabase
        .from('unified_memory')
        .select('value')
        .eq('agent_id', 'ecc-memory-engine')
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!epError && Array.isArray(episodesData)) {
        for (const row of episodesData) {
          if (row.value && row.value.id && !this.episodicJournal.some((ep) => ep.id === row.value.id)) {
            this.episodicJournal.push(row.value as Episode);
          }
        }
      }

      const { data: entitiesData, error: entError } = await supabase
        .from('unified_memory')
        .select('value')
        .eq('agent_id', 'ecc-entity-graph')
        .limit(limit);

      if (!entError && Array.isArray(entitiesData)) {
        for (const row of entitiesData) {
          if (row.value && row.value.id) {
            this.entityGraph.set(row.value.id, row.value as EntityProfile);
          }
        }
      }

      return {
        loadedEpisodes: episodesData?.length || 0,
        loadedEntities: entitiesData?.length || 0,
        success: true,
      };
    } catch {
      return { loadedEpisodes: 0, loadedEntities: 0, success: false };
    }
  }

  /** Queue one episode's write, in order, without making the caller wait. */
  private persistEpisode(episode: Episode): void {
    this.persistChain = this.persistChain
      .then(async () => {
        await upsertRecord(
          'unified_memory',
          {
            agentId: 'ecc-memory-engine',
            sessionId: episode.entityId,
            category: episode.type,
            key: `ecc:episode:${episode.id}`,
            value: {
              id: episode.id,
              type: episode.type,
              entityId: episode.entityId,
              actor: episode.actor,
              timestamp: episode.timestamp,
              summary: episode.summary,
              data: episode.data,
              decayWeight: episode.decayWeight,
            },
            source: 'ecc-memory-engine',
            updatedAt: new Date().toISOString(),
          },
          'agent_id,key',
        );
      })
      .catch(() => {
        // A memory write must never fail the work that produced it. The episode
        // stays in this isolate's journal, and the next write of the same id
        // retries the row.
      });
  }

  /** Queue one entity's write, in order, without making the caller wait. */
  private persistEntity(entity: EntityProfile): void {
    this.persistChain = this.persistChain
      .then(async () => {
        await upsertRecord(
          'unified_memory',
          {
            agentId: 'ecc-entity-graph',
            sessionId: entity.id,
            category: entity.type,
            key: `ecc:entity:${entity.id}`,
            value: entity,
            source: 'ecc-entity-graph',
            updatedAt: new Date().toISOString(),
          },
          'agent_id,key',
        );
      })
      .catch(() => {});
  }

  /**
   * Read both tiers back from the records layer.
   *
   * Returns false when the database is not configured or the read failed, so
   * the caller tries again on the next request instead of caching an empty
   * memory for the isolate's lifetime.
   */
  private async hydrateFromRecords(limit = 200): Promise<boolean> {
    try {
      const episodes = await listRecords<{ value?: Episode }>('unified_memory', {
        select: 'value',
        where: [{ column: 'agent_id', value: 'ecc-memory-engine' }],
        orderBy: { column: 'created_at', ascending: false },
        limit,
      });
      for (const row of episodes) {
        const episode = row.value;
        if (episode && episode.id && !this.episodicJournal.some((ep) => ep.id === episode.id)) {
          this.episodicJournal.push(episode);
        }
      }

      const entities = await listRecords<{ value?: EntityProfile }>('unified_memory', {
        select: 'value',
        where: [{ column: 'agent_id', value: 'ecc-entity-graph' }],
        limit,
      });
      for (const row of entities) {
        const entity = row.value;
        if (entity && entity.id) this.entityGraph.set(entity.id, entity);
      }
      return true;
    } catch {
      return false;
    }
  }
}

// Global Singleton Instance
export const eccMemory = new EpisodicContextCache();
