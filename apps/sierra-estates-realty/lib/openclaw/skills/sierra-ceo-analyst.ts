import { selectTieredRoute, type TierRouteDecision } from '@/lib/llm/bedrock-tier-router';
import { auditInventoryQuality, type InventoryAuditReport } from '@/lib/openclaw/coo-roles';
import type { FirewallListingInput } from '@/lib/openclaw/direct-owner-firewall';
import type { OpenClawSkillManifest } from '@/lib/openclaw/skills/sierra-ops-watchdog';
import { UnifiedMemoryAdapter } from '@/lib/openclaw/unified-memory-adapter';

export const SIERRA_CEO_ANALYST_MANIFEST: OpenClawSkillManifest = {
  id: 'sierra-ceo-analyst',
  name: 'Sierra CEO Analyst',
  role: 'ceo_analyst',
  modelTier: 'heavy',
  description:
    'Generates heavy-tier executive KPI digests, inventory quality audits (King Master + Drive + R2), and persists briefings to unified_memory (ceo_briefings scope).',
  channel: 'line-2',
  ownerFirewallRequired: true,
};

export interface CeoAnalystResult {
  skillId: 'sierra-ceo-analyst';
  route: TierRouteDecision;
  inventoryAudit: InventoryAuditReport;
  executiveSummary: string;
  persistedToUnifiedMemory: boolean;
}

export async function runSierraCeoAnalystSkill(params: {
  dateKey?: string;
  inventoryRows: FirewallListingInput[];
  memoryAdapter: UnifiedMemoryAdapter;
}): Promise<CeoAnalystResult> {
  const dateKey = params.dateKey ?? new Date().toISOString().slice(0, 10);
  const route = selectTieredRoute('skill:sierra-ceo-analyst', { tier: SIERRA_CEO_ANALYST_MANIFEST.modelTier });
  const inventoryAudit = auditInventoryQuality(params.inventoryRows);

  const executiveSummary = [
    `Sierra Estates Executive Quality Digest (${dateKey})`,
    `Scanned: ${inventoryAudit.scannedCount} | Clean: ${inventoryAudit.cleanCount} | Flagged: ${inventoryAudit.flaggedCount}`,
    `Missing Photos: ${inventoryAudit.countsByKind.missing_photos} | Price Anomalies: ${inventoryAudit.countsByKind.price_anomaly} | Invalid Phones: ${inventoryAudit.countsByKind.invalid_phone} | Pending Verification: ${inventoryAudit.countsByKind.pending_verification}`,
  ].join('\n');

  const writeRes = await params.memoryAdapter.writeCeoBriefing(
    `analyst:${dateKey}`,
    {
      dateKey,
      inventoryAudit,
      executiveSummary,
      modelTier: route.tier,
      modelProvider: route.provider,
    },
    'sierra-ceo-analyst',
  );

  return {
    skillId: 'sierra-ceo-analyst',
    route,
    inventoryAudit,
    executiveSummary,
    persistedToUnifiedMemory: writeRes.ok,
  };
}
