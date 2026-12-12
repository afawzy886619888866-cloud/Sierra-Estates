/**
 * @sierra-estates/inventory-pipeline
 *
 * Tier-aware unit ingestion into the master Supabase inventory:
 *   tier 1 owner  > tier 2 property_finder > tier 3 broker_top_50
 * with composite deduplication (compound + unit type + area ±3 % + bedrooms +
 * price ±5 % + normalized phone) and a DB-enforced duplicate guard.
 */

export * from './normalize';
export * from './dedupe';
export * from './tiers';
export * from './scoring';
export * from './orchestrator';
