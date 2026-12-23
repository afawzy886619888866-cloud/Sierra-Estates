/**
 * Property Finder Integration Service
 * Syncs leads and listings between Sierra Estates CRM and PF Enterprise API (OpenAPI 3.1.0)
 */

import { pfClient, PFListingRequest } from '../property-finder-client';
import {
  getRecord,
  getSupabaseAdmin,
  insertRecord,
  insertRecords,
  listRecords,
  updateRecord,
  upsertRecords,
} from '@sierra-estates/db';
import { Unit, Lead, COLLECTIONS, PropertyType } from '../models/schema';
import { PFListing, PFPropertyCategory, PFPropertyType } from '../property-finder/types';
import { resolveEgyptPfLocationId, SIERRA_PF_PROFILES } from '../property-finder/egypt-locations';
import { triggerNewListingNotification } from '../server/n8n';
import { toListingColumns } from '../server/listing-columns';
import {
  PublishGate,
  PublishGateError,
  PublishGateResult,
  PublishGateUnit,
} from './publish-gate';
import { canTransition, normalizeListingStatus } from './inventory/lifecycle';
import { EgyptListingValidator, sanitizePfText } from '../property-finder/validation';

/**
 * How many NEW Property Finder ads one run may insert.
 *
 * Each new ad still costs an owner-match probe and a notification, so this is
 * what keeps a page of a hundred new ads inside the Worker's 50-subrequest
 * ceiling. Existing ads are free to update: they go in one statement.
 */
const MAX_NEW_LISTINGS_PER_RUN = 10;

export interface PFLeadSyncSummary {
  created: number;
  updated: number;
  skipped: number;
}

export interface PublishListingOptions {
  /** Validate the gate + provider field contract WITHOUT calling the remote
   * PF API. Used by the controlled live test (Phase 12: "run Property Finder
   * in dry-run mode first"). Can also be forced globally with PF_DRY_RUN=true. */
  dryRun?: boolean;
  /** Optional explicit Property Finder Public Profile ID (`assignedTo.id`). */
  publicProfileId?: number;
}

export interface PublishListingResult {
  id?: string | number;
  reference?: string;
  dryRun?: boolean;
  alreadyPublished?: boolean;
  gate: PublishGateResult;
}

type BilingualGateUnit = PublishGateUnit & {
  titleAr?: string | null;
  descriptionAr?: string | null;
  priceFrequency?: string | null;
};

const COMMERCIAL_PF_TYPES = new Set<PFPropertyType>([
  'office-space',
  'retail',
  'shop',
  'show-room',
  'clinic',
  'medical-facility',
  'warehouse',
  'co-working-space',
  'business-center',
  'restaurant',
  'cafeteria',
  'factory',
  'staff-accommodation',
  'farm',
]);

export class PFIntegrationService {

  static async syncIncomingLeads(): Promise<PFLeadSyncSummary> {
    const summary: PFLeadSyncSummary = { created: 0, updated: 0, skipped: 0 };
    const pfLeads = await pfClient.fetchLeads({ perPage: '50' });
    const leads = Array.from(new Map(pfLeads.data.map((lead) => [lead.id, lead])).values());

    if (leads.length === 0) return summary;

    const existing = await listRecords<{ id: string; pfLeadId: string }>(COLLECTIONS.stakeholders, {
      where: [{ column: 'pfLeadId', op: 'in', value: leads.map((lead) => lead.id) }],
      select: 'id, pfLeadId',
    });
    const existingByPfLeadId = new Map(existing.map((lead) => [lead.pfLeadId, lead]));
    const newLeads: Array<Partial<Lead> & Record<string, unknown>> = [];
    const updatedLeads: Array<Partial<Lead> & Record<string, unknown>> = [];

    for (const lead of leads) {
      const existingLead = existingByPfLeadId.get(lead.id);
      const phone =
        lead.sender?.contacts?.find(c => c.type === 'phone' || c.type === 'whatsappUsername')?.value || '';
      const email = lead.sender?.contacts?.find(c => c.type === 'email')?.value || '';

      if (!phone && !existingLead) {
        summary.skipped++;
        continue;
      }

      // A phone or email the payload does not carry must not erase the one we
      // already hold. Until 2026-12-22 this object always included `phone`, so
      // every sync that arrived without a contact block wrote phone = '' over a
      // number we had: 95 Property Finder rows lost their number that way, and
      // the same person appears more than once in the list because of it.
      const payload: Partial<Lead> & Record<string, unknown> = {
        fullName: lead.sender?.name || 'Property Finder Lead',
        ...(phone ? { phone } : {}),
        ...(email ? { email } : {}),
        source: 'property-finder',
        stage: 'inbound',
        originChannel: `Property Finder (${lead.channel})`,
        pfLeadId: lead.id,
        pfListingReferenceNumber: lead.listing?.reference || '',
      };

      if (!existingLead) {
        newLeads.push({
          ...payload,
          automation: { botInitiated: false, scoringCompleted: false, whatsappFollowupSent: false, viewingReminderSent: false },
        });
        summary.created++;
      } else {
        updatedLeads.push({ id: existingLead.id, ...payload });
        summary.updated++;
      }
    }

    if (newLeads.length > 0) {
      await insertRecords(COLLECTIONS.stakeholders, newLeads);
    }
    if (updatedLeads.length > 0) {
      await upsertRecords(COLLECTIONS.stakeholders, updatedLeads, 'pf_lead_id');
    }

    return summary;
  }

  static async syncIncomingListings() {
    let imported = 0;
    let updated = 0;
    let skippedOwner = 0;

    const pfResult = await pfClient.searchListings({ perPage: '100', sort: '-updatedAt' });
    console.log('[PF API] Found listings count:', pfResult.data?.length || 0);

    // Tier 2 contract (migration 065): newest ad first, both server-side
    // (`sort=-updatedAt` above) and here, so a re-crawl can never let an older
    // ad displace a newer one in a bounded page.
    const listings = [...(pfResult.data || [])].sort((a, b) => {
      const ts = (l: PFListing) => Date.parse(String(l.updatedAt ?? l.createdAt ?? '')) || 0;
      return ts(b) - ts(a);
    });

    // One read for the whole page: which of these ads are already in the book?
    //
    // The old shape asked per ad and wrote per ad - two or three subrequests
    // each - so a hundred-ad page cost over two hundred round trips against a
    // Worker ceiling of fifty, and the run died with "Too many subrequests"
    // (2026-12-21, run 50898712663). The page is now one read, one insert and
    // one patch call, whatever its size.
    const refs = listings.map((l) => l.reference || String(l.id)).filter(Boolean);
    const existingRows = refs.length
      ? await listRecords<{ id: string; status?: string; sourceTier?: string; pfReferenceNumber?: string }>(
          COLLECTIONS.units,
          {
            where: [{ column: 'pfReferenceNumber', op: 'in', value: refs }],
            select: 'id, status, sourceTier, pfReferenceNumber',
            limit: refs.length,
          },
        )
      : [];
    const existingByRef = new Map(existingRows.map((row) => [String(row.pfReferenceNumber), row]));

    const patches: Array<{ id: string; patch: Record<string, unknown> }> = [];
    const pendingInserts: Array<{
      ref: string;
      row: Record<string, unknown>;
      title: string;
      price: number;
      compound: string;
    }> = [];
    let deferred = 0;

    for (const listing of listings) {
      const ref = listing.reference || String(listing.id);
      const existing = existingByRef.get(ref) ? [existingByRef.get(ref)!] : [];

      const priceVal =
        listing.price?.amounts?.sale ||
        listing.price?.amounts?.yearly ||
        listing.price?.amounts?.monthly ||
        0;

      let beds = 0;
      if (listing.bedrooms === 'studio') {
        beds = 0;
      } else if (listing.bedrooms) {
        beds = parseInt(String(listing.bedrooms), 10) || 0;
      }

      let baths = 0;
      if (listing.bathrooms && listing.bathrooms !== 'none') {
        baths = parseInt(String(listing.bathrooms), 10) || 0;
      }

      const locationName = listing.location?.name
        || (listing.location?.path ? listing.location.path.split('/').pop()?.trim() : '')
        || '';
      const compoundName = locationName
        || (listing.title?.en ? listing.title.en.split('-')[0]?.trim() : '')
        || 'General';

      const payload: Partial<Unit> = {
        title: listing.title?.en || listing.title?.ar || 'Property Finder Listing',
        description: listing.description?.en || listing.description?.ar || '',
        price: priceVal,
        propertyType: listing.type as PropertyType,
        status: 'available',
        dealType: listing.offeringType === 'rent' ? 'rent' : 'sale',
        category: listing.category || 'residential',
        bedrooms: beds,
        bathrooms: baths,
        area: listing.size || 0,
        compound: compoundName,
        location: locationName || undefined,
        pfReferenceNumber: ref,
        images: listing.media?.images?.map(i => i.original.url) || [],
      };

      const columnPayload = toListingColumns(payload as Record<string, unknown>);

      if (existing.length === 0) {
        // New ads are capped per run, because each one still needs an owner
        // match and a notification. The cap is named in the log rather than
        // being a silent shortfall: whatever is deferred is picked up by the
        // next run, newest first, which is the order this page arrives in.
        if (pendingInserts.length >= MAX_NEW_LISTINGS_PER_RUN) {
          deferred++;
          continue;
        }

        // Tier 2 contract (migration 065): never let a Property Finder ad create
        // a second row for a unit the owner workflow already holds.
        const ownerMatch = await this.findOwnerMatch(listing, compoundName, beds);
        if (ownerMatch) {
          skippedOwner++;
          continue;
        }

        pendingInserts.push({
          ref,
          row: {
            ...columnPayload,
            compound: (columnPayload.compound as string) || compoundName,
            title: (columnPayload.title as string) || payload.title || 'Property Finder Listing',
            publishStatus: 'REVIEW_REQUIRED',
            sourceTier: 'property_finder',
            // ck_listings_source_tier_rank (migration 070) requires tier 2 to
            // arrive with rank 2, and the column default is 4.
            sourceTierRank: 2,
          },
          title: payload.title || '',
          price: payload.price || 0,
          compound: payload.compound || payload.location || payload.city || '',
        });
        continue;
      }

      const { publishStatus: _publishStatus, verifiedAt: _verifiedAt, verifiedBy: _verifiedBy, ...updatePayload } = columnPayload;
      const storedStatus = existing[0]?.status;
      if (storedStatus && updatePayload.status) {
        if (
          normalizeListingStatus(storedStatus) === normalizeListingStatus(updatePayload.status as string) ||
          !canTransition(storedStatus, updatePayload.status as string)
        ) {
          delete (updatePayload as Record<string, unknown>).status;
        }
      }
      patches.push({ id: existing[0].id, patch: updatePayload });
    }

    if (pendingInserts.length > 0) {
      const inserted = await insertRecords<{ id: string; pfReferenceNumber?: string }>(
        COLLECTIONS.units,
        pendingInserts.map((entry) => entry.row),
      );
      imported = inserted.length;

      // Notify per new listing, keyed by the reference the insert returned:
      // PostgREST does not promise the rows come back in the order they were
      // sent, and a notification on the wrong unit is worse than none.
      const idByRef = new Map(inserted.map((row) => [String(row.pfReferenceNumber), row.id]));
      for (const entry of pendingInserts) {
        const id = idByRef.get(entry.ref);
        if (!id) continue;
        await triggerNewListingNotification({
          id,
          title: entry.title,
          price: entry.price,
          compound: entry.compound,
        });
      }
    }

    if (patches.length > 0) {
      // One statement for the whole page (migration 095 widened this function to
      // carry the columns the sync writes). The count is checked: a patch
      // addressed to a row that does not exist updates nothing and reports
      // success, which is how writes went missing on 2026-12-21.
      const { data, error } = await getSupabaseAdmin().rpc('rpc_apply_listing_patches', {
        p_patches: patches,
      });
      if (error) {
        throw new Error(`[sync-listings] batched update failed for ${patches.length} row(s): ${error.message}`);
      }
      const applied = Number(data ?? 0);
      if (applied < patches.length) {
        throw new Error(
          `[sync-listings] applied ${applied} of ${patches.length} patch(es) - the rest address rows that do not exist`,
        );
      }
      updated = applied;
    }

    if (deferred > 0) {
      console.warn(
        `[sync-listings] ${deferred} new listing(s) deferred to the next run: at most ${MAX_NEW_LISTINGS_PER_RUN} new rows are written per page so the run fits the subrequest ceiling`,
      );
    }

    return { imported, updated, skippedOwner, deferred };
  }

  /**
   * Does this Property Finder ad duplicate a unit the owner workflow already
   * holds? Uses the migration-065 probe so the rule is the same one the
   * ingestion pipeline applies — ±3 % area, ±5 % price, same compound/type/
   * bedrooms, phone treated as a wildcard when the ad carries none.
   */
  private static async findOwnerMatch(
    listing: PFListing,
    compound: string,
    bedrooms: number,
  ): Promise<boolean> {
    const area = Number(listing.size ?? 0);
    const price =
      Number(listing.price?.amounts?.sale ??
        listing.price?.amounts?.yearly ??
        listing.price?.amounts?.monthly ??
        0);
    if (!(area > 0) || !(price > 0) || !compound) return false;

    try {
      const { data, error } = await getSupabaseAdmin().rpc('rpc_listing_duplicate_probe', {
        p_compound: compound,
        p_type: String(listing.type ?? ''),
        p_bedrooms: bedrooms,
        p_area: area,
        p_price: price,
        p_phone: '',
        p_exclude_id: null,
      });
      if (error) return false; // fail open: a broken probe must not block ingestion
      return Array.isArray(data) && data.some((row) => row.source_tier === 'owner');
    } catch {
      return false;
    }
  }

  /**
   * The evidence public.listings_publish_gate() reads and this gate cannot see
   * on its own (migration 126):
   *
   *   - the compound as it exists in public.compounds, with the database's own
   *     predicate: exact name, or a compound name contained in the text;
   *   - the phone through public.listing_contact_phone(), which reads the
   *     columns, the owners register by id and by name, the intake that created
   *     the unit, the broker message, and the chat handle.
   *
   * Resolving both here is what makes the app's verdict and the database's
   * verdict the same verdict. Neither lookup can pass a unit the database holds:
   * an unresolved compound stays unresolved, an absent phone stays absent.
   */
  private static async gateEvidence(unit: PublishGateUnit): Promise<PublishGateUnit> {
    const db = getSupabaseAdmin();
    const extra = unit as unknown as {
      code?: string | null;
      ownerId?: string | null;
      ownerName?: string | null;
      rawData?: Record<string, unknown> | null;
    };

    const text = String(unit.compound ?? unit.location ?? '').trim();
    let locationResolved: string | null = null;
    if (text) {
      const { data } = await db.from('compounds').select('name').limit(1000);
      const names = ((data ?? []) as Array<{ name?: string | null }>)
        .map((row) => String(row.name ?? '').trim())
        .filter(Boolean);
      const lower = text.toLowerCase();
      const exact = names.find((name) => name.toLowerCase() === lower);
      const contained = names
        .filter((name) => lower.includes(name.toLowerCase()))
        .sort((a, b) => b.length - a.length)[0];
      locationResolved = exact ?? contained ?? null;
    }

    const { data: phone } = await db.rpc('listing_contact_phone', {
      p_code: extra.code ?? null,
      p_owner_phone: unit.ownerPhone ?? null,
      p_broker_phone: unit.brokerPhone ?? null,
      p_owner_id: extra.ownerId ?? null,
      p_owner_name: extra.ownerName ?? null,
      p_raw: extra.rawData ?? null,
    });

    return {
      ...unit,
      locationResolved,
      contactPhone: typeof phone === 'string' && phone.trim() !== '' ? phone : null,
    };
  }

  /**
   * Evaluate the 8-condition C6 publish gate for a unit WITHOUT any remote
   * calls. Exposed so admin preview queues and tests can show exactly why a
   * record is or is not eligible.
   */
  static async evaluatePublishGate(unitId: string): Promise<PublishGateResult> {
    const unit = await getRecord<PublishGateUnit>(COLLECTIONS.units, unitId);
    if (!unit) throw new Error('Unit not found');
    return PublishGate.evaluate(await PFIntegrationService.gateEvidence(unit));
  }

  static async publishListing(unitId: string, options: PublishListingOptions = {}): Promise<PublishListingResult> {
    const unit = await getRecord<BilingualGateUnit>(COLLECTIONS.units, unitId);
    if (!unit) throw new Error('Unit not found');

    // ── PUBLISH GATE (Phase 4) ──
    // Evaluated against the same evidence the database reads (migration 126):
    // the compound resolved in public.compounds and the phone resolved through
    // public.listing_contact_phone(). Two different rules for one record is how
    // a unit gets published here and held there.
    const gate = PublishGate.evaluate(await PFIntegrationService.gateEvidence(unit));
    if (!gate.eligible) {
      throw new PublishGateError(gate);
    }

    // ── IDEMPOTENCY ──
    const automation: Record<string, unknown> =
      (unit.automation as Record<string, unknown> | undefined) ?? {};
    if (automation.isPublishedToPF === true && unit.pfReferenceNumber) {
      return {
        id: unit.pfReferenceNumber,
        reference: unit.pfReferenceNumber,
        alreadyPublished: true,
        gate,
      };
    }

    // §21: a PF listing carries only real unit data.
    const incomplete: string[] = [];
    if (!(Number(unit.price) > 0)) incomplete.push('price');
    if (!unit.propertyType) incomplete.push('propertyType');
    if (!(Number(unit.bedrooms) >= 0) || unit.bedrooms == null) incomplete.push('bedrooms');
    if (!(Number(unit.bathrooms) >= 0) || unit.bathrooms == null) incomplete.push('bathrooms');
    if (!(Number(unit.area) > 0)) incomplete.push('area');
    if (!unit.title) incomplete.push('title');
    if (incomplete.length > 0) {
      throw new Error(
        `Unit ${unitId} is not complete enough to publish to Property Finder — missing: ${incomplete.join(', ')}. Fill the record first; no default values are invented.`
      );
    }

    const locationId = await this.resolveLocationId(unit);
    if (locationId === null) {
      const lookup = unit.compound || unit.location || unit.city || '(no location on record)';
      throw new Error(
        `Could not resolve a Property Finder location for unit ${unitId} (searched: "${lookup}"). The old behavior silently published to location id 1 — add a compound→location mapping instead of guessing.`
      );
    }

    const isRent = unit.dealType === 'rent';
    const mappedType = this.mapPropertyType(unit.propertyType);
    const category: PFPropertyCategory = COMMERCIAL_PF_TYPES.has(mappedType)
      ? 'commercial'
      : 'residential';

    const rentPeriod: 'monthly' | 'yearly' =
      unit.priceFrequency === 'yearly' ? 'yearly' : 'monthly';
    const assignedProfileId =
      options.publicProfileId ||
      Number(process.env.PF_DEFAULT_PUBLIC_PROFILE_ID) ||
      SIERRA_PF_PROFILES.company;

    const cleanTitleEn = sanitizePfText(unit.title);
    const cleanTitleAr = unit.titleAr ? sanitizePfText(unit.titleAr) : undefined;
    const cleanDescEn = sanitizePfText(unit.description || unit.title);
    const cleanDescAr = unit.descriptionAr ? sanitizePfText(unit.descriptionAr) : undefined;

    const pfListing: PFListingRequest = {
      reference: unit.pfReferenceNumber || `SB-${unitId.slice(0, 8)}`,
      title: {
        en: cleanTitleEn,
        ...(cleanTitleAr ? { ar: cleanTitleAr } : {}),
      },
      description: {
        en: cleanDescEn,
        ...(cleanDescAr ? { ar: cleanDescAr } : {}),
      },
      price: isRent
        ? {
            type: rentPeriod,
            amounts: rentPeriod === 'yearly' ? { yearly: unit.price } : { monthly: unit.price },
          }
        : {
            type: 'sale',
            amounts: { sale: unit.price },
          },
      type: mappedType,
      category,
      offeringType: isRent ? 'rent' : 'sale',
      bedrooms: Number(unit.bedrooms) === 0 ? 'studio' : String(unit.bedrooms),
      bathrooms: Number(unit.bathrooms) === 0 ? 'none' : String(unit.bathrooms),
      size: Number(unit.area),
      location: { id: locationId },
      assignedTo: { id: assignedProfileId },
      media: {
        images: (unit.images || []).map(url => ({ original: { url } })),
      },
    };

    const validation = EgyptListingValidator.validate(pfListing);
    if (!validation.isValid) {
      throw new Error(
        `PF listing request failed provider validation: ${validation.errors.join('; ')}`
      );
    }

    const dryRun = options.dryRun === true || process.env.PF_DRY_RUN === 'true';
    if (dryRun) {
      return {
        dryRun: true,
        gate,
        reference: pfListing.reference,
      };
    }

    const result = await pfClient.createListing(pfListing);

    if (result.id) {
      try {
        await pfClient.publishListing(result.id);
      } catch (publishErr: unknown) {
        const errMsg = publishErr instanceof Error ? publishErr.message : String(publishErr);
        await updateRecord(COLLECTIONS.units, unitId, {
          automation: { ...automation, isPublishedToPF: false, pfPendingPublish: true },
          pfReferenceNumber: result.reference || String(result.id),
          pfStatus: 'pending_publish',
          lastSyncAt: new Date().toISOString(),
          syncSource: 'property-finder',
        });
        throw new Error(
          `PF listing created (id ${result.id}) but remote publish failed: ${errMsg}. Record marked pending_publish — retry is safe.`
        );
      }
    }

    await updateRecord(COLLECTIONS.units, unitId, {
      automation: { ...automation, isPublishedToPF: true, pfPendingPublish: false },
      pfReferenceNumber: result.reference || String(result.id),
      pfStatus: 'published',
      lastSyncAt: new Date().toISOString(),
      syncSource: 'property-finder',
    });

    return { ...result, gate };
  }

  private static async resolveLocationId(unit: Unit): Promise<number | null> {
    // §21: no 'New Cairo' fallback lookup and no fabricated location id 1.
    const candidates = [unit.compound, unit.location, unit.city].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    );
    if (candidates.length === 0) return null;

    // 1. Try live Atlas /v1/locations endpoint first when available
    try {
      const result = await pfClient.searchLocations(candidates[0]);
      if (result.data?.[0]?.id) {
        return Number(result.data[0].id);
      }
    } catch {
      // Atlas /v1/locations returns 404 on accounts without location-tree browse;
      // fall through to verified Egypt static catalog.
    }

    // 2. Verified Egypt Property Finder integer location catalog (never guesses)
    for (const candidate of candidates) {
      const resolved = resolveEgyptPfLocationId(candidate);
      if (resolved !== null) {
        return resolved;
      }
    }
    return null;
  }

  private static mapPropertyType(type: string): PFPropertyType {
    const mapping: Record<string, PFPropertyType> = {
      apartment: 'apartment',
      studio: 'apartment',
      villa: 'villa',
      'standalone villa': 'villa',
      'standalone-villa': 'villa',
      townhouse: 'townhouse',
      'town house': 'townhouse',
      'town-house': 'townhouse',
      penthouse: 'penthouse',
      duplex: 'duplex',
      chalet: 'chalet',
      'twin-house': 'twin-house',
      'twin house': 'twin-house',
      twinhouse: 'twin-house',
      palace: 'palace',
      roof: 'roof',
      'hotel-apartment': 'hotel-apartment',
      land: 'land',
      office: 'office-space',
      'office-space': 'office-space',
      clinic: 'clinic',
      retail: 'retail',
      shop: 'shop',
      'whole-building': 'whole-building',
      'full-floor': 'full-floor',
      'half-floor': 'half-floor',
    };
    const mapped = mapping[type?.trim().toLowerCase()];
    if (!mapped) {
      throw new Error(
        `Unknown property type "${type}" has no Property Finder mapping — refusing to default to 'apartment'.`
      );
    }
    return mapped;
  }
}
