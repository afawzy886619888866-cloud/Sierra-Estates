import { selectTieredRoute, type TierRouteDecision } from '@/lib/llm/bedrock-tier-router';
import {
  runSuperBrokerConcierge,
  type SuperBrokerConciergeInput,
  type SuperBrokerConciergeOutput,
} from '@/lib/openclaw/coo-roles';
import type { OpenClawSkillManifest } from '@/lib/openclaw/skills/sierra-ops-watchdog';

export const SIERRA_SUPER_BROKER_MANIFEST: OpenClawSkillManifest = {
  id: 'sierra-super-broker',
  name: 'Sierra Super-Broker Concierge',
  role: 'super_broker',
  modelTier: 'heavy',
  description:
    'Operates on line-2 alongside Leila with shared unified_memory (client_memory scope), strict verified inventory grounding, and zero Owner_Phone leaks.',
  channel: 'line-2',
  ownerFirewallRequired: true,
};

export interface SuperBrokerSkillResult {
  skillId: 'sierra-super-broker';
  route: TierRouteDecision;
  output: SuperBrokerConciergeOutput;
}

export async function runSierraSuperBrokerSkill(
  input: SuperBrokerConciergeInput,
): Promise<SuperBrokerSkillResult> {
  const route = selectTieredRoute('skill:sierra-super-broker', { tier: SIERRA_SUPER_BROKER_MANIFEST.modelTier });
  const output = await runSuperBrokerConcierge(input);
  return {
    skillId: 'sierra-super-broker',
    route,
    output,
  };
}
