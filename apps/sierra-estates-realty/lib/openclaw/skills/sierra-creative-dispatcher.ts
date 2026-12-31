import { selectTieredRoute, type TierRouteDecision } from '@/lib/llm/bedrock-tier-router';
import { AgentJobsController, type AgentJobRow } from '@/lib/openclaw/agent-jobs';
import {
  SIERRA_PUBLIC_ADVISOR_EN,
  SIERRA_PUBLIC_PHONE_DISPLAY,
  SIERRA_PUBLIC_SITE,
  applyDirectOwnerFirewall,
  type FirewallListingInput,
} from '@/lib/openclaw/direct-owner-firewall';
import type { OpenClawSkillManifest } from '@/lib/openclaw/skills/sierra-ops-watchdog';

export const SIERRA_CREATIVE_DISPATCHER_MANIFEST: OpenClawSkillManifest = {
  id: 'sierra-creative-dispatcher',
  name: 'Sierra Creative Dispatcher',
  role: 'creative_dispatcher',
  modelTier: 'fast',
  description:
    'Enqueues brochure, teaser, and media-pack creative jobs into closed-loop agent_jobs while enforcing public contact (+20 113 389 2192 / sierra-estates.net) and redacting Owner_Phone.',
  channel: 'internal',
  ownerFirewallRequired: true,
};

export interface CreativeDispatchResult {
  skillId: 'sierra-creative-dispatcher';
  route: TierRouteDecision;
  job: AgentJobRow;
  sanitizedPayload: {
    unitCode: string;
    compound: string;
    price: number;
    publicContactName: string;
    publicContactPhone: string;
    publicWebsite: string;
  };
}

export async function runSierraCreativeDispatcherSkill(params: {
  unit: FirewallListingInput;
  assetKind: 'brochure_v3' | 'social_teaser' | 'whatsapp_card';
  jobsController: AgentJobsController;
}): Promise<CreativeDispatchResult> {
  const route = selectTieredRoute('skill:sierra-creative-dispatcher', {
    tier: SIERRA_CREATIVE_DISPATCHER_MANIFEST.modelTier,
  });

  const safeUnit = applyDirectOwnerFirewall(params.unit, {
    audience: 'public_client',
    requesterParty: 'client',
  });

  const sanitizedPayload = {
    unitCode: safeUnit.code,
    compound: safeUnit.compound,
    price: safeUnit.price,
    publicContactName: SIERRA_PUBLIC_ADVISOR_EN,
    publicContactPhone: SIERRA_PUBLIC_PHONE_DISPLAY,
    publicWebsite: SIERRA_PUBLIC_SITE,
  };

  const job = await params.jobsController.enqueue({
    jobType: `creative:${params.assetKind}`,
    arm: 'sierra-creative-dispatcher',
    payload: sanitizedPayload,
    maxAttempts: 2,
  });

  return {
    skillId: 'sierra-creative-dispatcher',
    route,
    job,
    sanitizedPayload,
  };
}
