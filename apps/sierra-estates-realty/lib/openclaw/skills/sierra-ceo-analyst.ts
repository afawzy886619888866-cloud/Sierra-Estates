import { selectTieredRoute, type TierRouteDecision } from '@/lib/llm/bedrock-tier-router';
import {
  auditInventoryQuality,
  handleArabicCeoCommand,
  type ArabicCeoCommandInput,
  type ArabicCeoCommandResult,
  type InventoryAuditReport,
} from '@/lib/openclaw/coo-roles';
import type { FirewallListingInput } from '@/lib/openclaw/direct-owner-firewall';
import type { OpenClawSkillManifest } from '@/lib/openclaw/skills/sierra-ops-watchdog';
import { UnifiedMemoryAdapter } from '@/lib/openclaw/unified-memory-adapter';

export const SIERRA_CEO_ANALYST_MANIFEST: OpenClawSkillManifest = {
  id: 'sierra-ceo-analyst',
  name: 'Sierra CEO Analyst',
  role: 'ceo_analyst',
  modelTier: 'heavy',
  description:
    'Generates heavy-tier executive KPI digests, handles Arabic CEO commands (تقرير نهاري / وحدات جديدة / عملاء جدد / معاينات اليوم / بحث), runs inventory quality audits, and persists briefings to unified_memory.',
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

export interface CeoAnalystCommandSkillResult {
  skillId: 'sierra-ceo-analyst';
  route: TierRouteDecision;
  commandResult: ArabicCeoCommandResult;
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

export async function runSierraCeoAnalystCommandSkill(
  input: ArabicCeoCommandInput,
): Promise<CeoAnalystCommandSkillResult> {
  const route = selectTieredRoute('skill:sierra-ceo-analyst', { tier: SIERRA_CEO_ANALYST_MANIFEST.modelTier });
  const commandResult = await handleArabicCeoCommand(input);
  return {
    skillId: 'sierra-ceo-analyst',
    route,
    commandResult,
  };
}
