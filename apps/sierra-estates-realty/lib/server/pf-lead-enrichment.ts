/**
 * Fill a Property Finder lead's unit fields from OUR OWN inventory.
 *
 * Why this exists (owner direction 2026-12-18): 674 of 856 PF leads carry
 * nothing but a name and a phone, so the lead book cannot say what the person
 * asked about. Part of that is the payload — a PF lead event carries its
 * listing as `{ id, reference }` only, with no area, price or compound — so the
 * reference is all we can persist at intake. The rest is ours to fill: when the
 * reference is one of our own units (listings.pf_reference_number), the
 * compound, sub-area and property type are already in the database.
 *
 * Rules:
 *  · It only FILLS EMPTY FIELDS. A person's edit is never overwritten by an
 *    automatic enrichment, which is the whole reason this is a separate step
 *    instead of more columns on the upsert.
 *  · It never throws. Intake must not fail because an enrichment could not run;
 *    the caller gets false and the lead is exactly as PF sent it.
 *  · IT MAKES NO NETWORK CALL, ON PURPOSE — DO NOT ADD ONE HERE.
 *    When the reference is not one of our units (a competitor's listing), the
 *    area can only come from Property Finder's listing API. That call belongs
 *    in a scheduled backfill with retries and a rate limit, NOT in the lead
 *    webhook: PF expects a fast 200, and a slow or failing upstream inside
 *    intake is exactly how you get retries, duplicate events and a lead book
 *    that quietly stops filling. Owner direction 2026-12-18: the intake path
 *    does the least it can and returns fast, the same rule that made the
 *    inventory snapshot cheap. The reference is stored in its own column so
 *    that job can exist later without changing this one.
 */

import 'server-only';

import { listRecords, updateRecord } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

interface LeadRow {
  id?: string;
  targetCompound?: string | null;
  zone?: string | null;
  preferredPropertyType?: string | null;
  budgetCurrency?: string | null;
}

interface ListingRow {
  compound?: string | null;
  zone?: string | null;
  propertyType?: string | null;
  priceCurrency?: string | null;
}

export interface PfLeadEnrichmentResult {
  enriched: boolean;
  reason?: 'no_reference' | 'lead_not_found' | 'unit_not_found' | 'nothing_to_fill' | 'error';
}

export async function enrichPfLeadFromInventory(params: {
  pfLeadId?: string | null;
  listingRef?: string | null;
}): Promise<PfLeadEnrichmentResult> {
  const pfLeadId = (params.pfLeadId || '').trim();
  const listingRef = (params.listingRef || '').trim();
  if (!listingRef) return { enriched: false, reason: 'no_reference' };

  try {
    const leads = await listRecords<LeadRow>('leads', {
      // COLUMNS, NOT * (2026-01-02): LeadRow is the whole contract - the
      // matcher reads these five fields and nothing else.
      select: 'id,targetCompound,zone,preferredPropertyType,budgetCurrency',
      where: [{ column: 'pfLeadId', op: 'eq', value: pfLeadId }],
      limit: 1,
    });
    const lead = Array.isArray(leads) ? leads[0] : undefined;
    if (!lead?.id) return { enriched: false, reason: 'lead_not_found' };

    // Already carries what we could add: do not touch the row at all.
    const needsCompound = !lead.targetCompound;
    const needsZone = !lead.zone;
    const needsType = !lead.preferredPropertyType;
    const needsCurrency = !lead.budgetCurrency;
    if (!needsCompound && !needsZone && !needsType && !needsCurrency) {
      return { enriched: false, reason: 'nothing_to_fill' };
    }

    const units = await listRecords<ListingRow>('listings', {
      where: [{ column: 'pfReferenceNumber', op: 'eq', value: listingRef }],
      limit: 1,
    });
    const unit = Array.isArray(units) ? units[0] : undefined;
    if (!unit) return { enriched: false, reason: 'unit_not_found' };

    const patch: Record<string, unknown> = {};
    if (needsCompound && unit.compound) patch.targetCompound = unit.compound;
    if (needsZone && unit.zone) patch.zone = unit.zone;
    if (needsType && unit.propertyType) patch.preferredPropertyType = unit.propertyType;
    if (needsCurrency && unit.priceCurrency) patch.budgetCurrency = unit.priceCurrency;

    if (Object.keys(patch).length === 0) return { enriched: false, reason: 'nothing_to_fill' };

    patch.updatedAt = new Date().toISOString();
    await updateRecord('leads', lead.id, patch);
    return { enriched: true };
  } catch (err) {
    logger.warn(
      '[pf-lead-enrichment] skipped',
      err instanceof Error ? err.message : String(err),
    );
    return { enriched: false, reason: 'error' };
  }
}
