import { selectTieredRoute, type ModelTier, type TierRouteDecision } from '@/lib/llm/bedrock-tier-router';
import { AgentJobsController, type AgentJobRow, type ProofOfExecution } from '@/lib/openclaw/agent-jobs';
import { runCeoWatchdogDigest, type CeoDigestReport, type SubsystemProbeStatus } from '@/lib/openclaw/coo-roles';
import { UnifiedMemoryAdapter } from '@/lib/openclaw/unified-memory-adapter';

export interface OpenClawSkillManifest {
  id: string;
  name: string;
  role:
    | 'ceo_watchdog'
    | 'code_guardian'
    | 'super_broker'
    | 'broker_matchmaker'
    | 'creative_dispatcher'
    | 'ceo_analyst'
    | 'whatsapp_dispatcher';
  modelTier: ModelTier;
  description: string;
  channel: 'line-2' | 'broker-group' | 'internal';
  ownerFirewallRequired: boolean;
}

export const SIERRA_OPS_WATCHDOG_MANIFEST: OpenClawSkillManifest = {
  id: 'sierra-ops-watchdog',
  name: 'Sierra Ops Watchdog',
  role: 'ceo_watchdog',
  modelTier: 'fast',
  description:
    'Monitors WF-1, R2, OpenWA, and closed-loop agent_jobs; auto-retries up to 2x and escalates exact blockers to Ahmed Fawzy on line-2.',
  channel: 'line-2',
  ownerFirewallRequired: false,
};

export interface OpsWatchdogSkillResult {
  skillId: 'sierra-ops-watchdog';
  route: TierRouteDecision;
  report: CeoDigestReport;
}

export async function runSierraOpsWatchdogSkill(params: {
  dateKey?: string;
  subsystems: SubsystemProbeStatus[];
  jobsController: AgentJobsController;
  memoryAdapter: UnifiedMemoryAdapter;
  jobExecutors?: Record<string, (job: AgentJobRow) => Promise<ProofOfExecution | null>>;
  dryRun?: boolean;
}): Promise<OpsWatchdogSkillResult> {
  const route = selectTieredRoute('skill:sierra-ops-watchdog', { tier: SIERRA_OPS_WATCHDOG_MANIFEST.modelTier });
  const report = await runCeoWatchdogDigest(params);
  return {
    skillId: 'sierra-ops-watchdog',
    route,
    report,
  };
}
