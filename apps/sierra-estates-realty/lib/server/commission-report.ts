/**
 * commission-report.ts — read-only aggregation over public.deals for the
 * commission and owner report at /admin/reports/commission.
 *
 * Ground rules:
 *   • READ ONLY. Nothing here writes to the database, and no caller may use it
 *     to change a deal, a commission percentage or a stage.
 *   • No invented money. A deal with no commission_amount contributes 0 to
 *     commission totals and is counted separately as `missingCommission`, so a
 *     blank field never looks like a zero commission.
 *   • No invented currency. public.deals carries no currency column, so the
 *     report never prints a symbol; it says the amounts are as recorded.
 *   • Commission rules are not applied here. commission_amount is whatever the
 *     deals API derived from deal_value × commission_percentage at write time.
 */

import type { RecordData } from '@sierra-estates/db';
import { CLOSED_STAGES, DEAL_STAGES, type DealStage } from './deal-stages';

export interface CommissionBucket {
  key: string;
  dealCount: number;
  value: number;
  commission: number;
}

export interface CommissionDealRow {
  id: string;
  stage: string;
  value: number;
  commissionPercentage: number | null;
  commission: number;
  missingCommission: boolean;
  targetClosingDate: string | null;
  updatedAt: string | null;
  leadName: string | null;
  unitCode: string | null;
  compound: string | null;
  ownerName: string | null;
  agentId: string | null;
}

export interface CommissionReport {
  generatedAt: string;
  totals: {
    dealCount: number;
    openCount: number;
    wonCount: number;
    lostCount: number;
    openValue: number;
    openCommission: number;
    wonValue: number;
    wonCommission: number;
    lostValue: number;
    missingCommission: number;
  };
  byStage: CommissionBucket[];
  byMonth: CommissionBucket[];
  byAgent: CommissionBucket[];
  byOwner: CommissionBucket[];
  deals: CommissionDealRow[];
}

function num(value: unknown): number {
  const n = typeof value === 'string' ? parseFloat(value) : (value as number);
  return Number.isFinite(n) ? n : 0;
}

/**
 * listRecords converts Postgres snake_case into camelCase at the boundary
 * (see packages/db/lib/records.ts toRecord), so read the camelCase field first
 * and fall back to the raw column name for fixtures and direct row shapes.
 */
function pick(row: RecordData, camel: string, snake: string): unknown {
  const value = row[camel];
  return value === undefined ? row[snake] : value;
}

function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

function isClosed(stage: string): boolean {
  return (CLOSED_STAGES as readonly string[]).includes(stage);
}

function bucketAdd(map: Map<string, CommissionBucket>, key: string, value: number, commission: number) {
  const current = map.get(key) ?? { key, dealCount: 0, value: 0, commission: 0 };
  current.dealCount += 1;
  current.value += value;
  current.commission += commission;
  map.set(key, current);
}

/** `YYYY-MM` of the closing month, falling back to the record's creation month. */
function monthKey(row: RecordData): string {
  const target = str(pick(row, 'targetClosingDate', 'target_closing_date'));
  if (target && /^\d{4}-\d{2}/.test(target)) return target.slice(0, 7);
  const created = str(pick(row, 'createdAt', 'created_at'));
  if (created && /^\d{4}-\d{2}/.test(created)) return `${created.slice(0, 7)} (no close date)`;
  return 'no date';
}

export function buildCommissionReport(
  dealRows: RecordData[],
  listingById: Map<string, RecordData>,
  leadById: Map<string, RecordData>,
  now: Date = new Date(),
): CommissionReport {
  const totals = {
    dealCount: 0,
    openCount: 0,
    wonCount: 0,
    lostCount: 0,
    openValue: 0,
    openCommission: 0,
    wonValue: 0,
    wonCommission: 0,
    lostValue: 0,
    missingCommission: 0,
  };
  const stageMap = new Map<string, CommissionBucket>();
  const monthMap = new Map<string, CommissionBucket>();
  const agentMap = new Map<string, CommissionBucket>();
  const ownerMap = new Map<string, CommissionBucket>();

  // Seed every stage so an empty stage still shows as 0 rather than vanishing.
  for (const stage of DEAL_STAGES) stageMap.set(stage, { key: stage, dealCount: 0, value: 0, commission: 0 });

  const deals: CommissionDealRow[] = dealRows.map((row) => {
    const stage = str(row.stage) ?? 'proposal';
    const value = num(pick(row, 'dealValue', 'deal_value'));
    const rawPct = pick(row, 'commissionPercentage', 'commission_percentage');
    const pct = rawPct === null || rawPct === undefined ? null : num(rawPct);
    const commission = num(pick(row, 'commissionAmount', 'commission_amount'));
    const missingCommission = commission === 0 && value > 0;
    const listingId = pick(row, 'listingId', 'listing_id');
    const leadId = pick(row, 'leadId', 'lead_id');
    const listing = listingId ? listingById.get(String(listingId)) : undefined;
    const lead = leadId ? leadById.get(String(leadId)) : undefined;
    const agentId = str(pick(row, 'agentId', 'agent_id'));
    const ownerName = listing ? str(pick(listing, 'ownerName', 'owner_name')) : null;

    totals.dealCount += 1;
    if (missingCommission) totals.missingCommission += 1;

    if (stage === 'closed_won') {
      totals.wonCount += 1;
      totals.wonValue += value;
      totals.wonCommission += commission;
    } else if (stage === 'closed_lost') {
      totals.lostCount += 1;
      totals.lostValue += value;
    } else {
      totals.openCount += 1;
      totals.openValue += value;
      totals.openCommission += commission;
    }

    bucketAdd(stageMap, stage, value, commission);
    if (!isClosed(stage)) {
      bucketAdd(monthMap, monthKey(row), value, commission);
      bucketAdd(agentMap, agentId ?? 'unassigned', value, commission);
      bucketAdd(ownerMap, ownerName ?? 'owner not recorded', value, commission);
    }

    return {
      id: String(row.id),
      stage,
      value,
      commissionPercentage: pct,
      commission,
      missingCommission,
      targetClosingDate: str(pick(row, 'targetClosingDate', 'target_closing_date')),
      updatedAt: str(pick(row, 'updatedAt', 'updated_at')),
      leadName: lead ? str(pick(lead, 'fullName', 'full_name')) : null,
      unitCode: listing ? str(listing.code) : null,
      compound: listing ? str(listing.compound) : null,
      ownerName,
      agentId,
    };
  });

  const sorted = (map: Map<string, CommissionBucket>) =>
    Array.from(map.values()).sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));

  return {
    generatedAt: now.toISOString(),
    totals,
    byStage: DEAL_STAGES.map((s: DealStage) => stageMap.get(s)!),
    byMonth: Array.from(monthMap.values()).sort((a, b) => a.key.localeCompare(b.key)),
    byAgent: sorted(agentMap),
    byOwner: sorted(ownerMap),
    deals: deals.sort((a, b) => b.value - a.value),
  };
}
