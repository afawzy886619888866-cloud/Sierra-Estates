import { selectTieredRoute, type TierRouteDecision } from '@/lib/llm/bedrock-tier-router';
import {
  matchBrokerDemand,
  type BrokerDemandRequest,
  type BrokerMatchMode,
  type BrokerMatchResult,
} from '@/lib/openclaw/coo-roles';
import type { FirewallListingInput } from '@/lib/openclaw/direct-owner-firewall';
import type { OpenClawSkillManifest } from '@/lib/openclaw/skills/sierra-ops-watchdog';

export const SIERRA_BROKER_MATCHMAKER_MANIFEST: OpenClawSkillManifest = {
  id: 'sierra-broker-matchmaker',
  name: 'Sierra B2B Broker Matchmaker',
  role: 'broker_matchmaker',
  modelTier: 'fast',
  description:
    'Matches B2B broker demand for the Official WhatsApp Broker Group with BROKER_MATCH_MODE toggle (free_growth | referral_10pct) and Strict Direct Owner Firewall.',
  channel: 'broker-group',
  ownerFirewallRequired: true,
};

export interface BrokerMatchmakerSkillResult {
  skillId: 'sierra-broker-matchmaker';
  route: TierRouteDecision;
  result: BrokerMatchResult;
}

export function runSierraBrokerMatchmakerSkill(params: {
  demand: BrokerDemandRequest;
  inventory: FirewallListingInput[];
  mode?: BrokerMatchMode;
}): BrokerMatchmakerSkillResult {
  const route = selectTieredRoute('skill:sierra-broker-matchmaker', {
    tier: SIERRA_BROKER_MATCHMAKER_MANIFEST.modelTier,
  });
  const result = matchBrokerDemand(params);
  return {
    skillId: 'sierra-broker-matchmaker',
    route,
    result,
  };
}
