import {
  SIERRA_OPS_WATCHDOG_MANIFEST,
  runSierraOpsWatchdogSkill,
  type OpenClawSkillManifest,
} from '@/lib/openclaw/skills/sierra-ops-watchdog';
import {
  SIERRA_CODE_GUARDIAN_MANIFEST,
  runSierraCodeGuardianSkill,
} from '@/lib/openclaw/skills/sierra-code-guardian';
import {
  SIERRA_SUPER_BROKER_MANIFEST,
  runSierraSuperBrokerSkill,
} from '@/lib/openclaw/skills/sierra-super-broker';
import {
  SIERRA_BROKER_MATCHMAKER_MANIFEST,
  runSierraBrokerMatchmakerSkill,
} from '@/lib/openclaw/skills/sierra-broker-matchmaker';
import {
  SIERRA_CREATIVE_DISPATCHER_MANIFEST,
  runSierraCreativeDispatcherSkill,
} from '@/lib/openclaw/skills/sierra-creative-dispatcher';
import {
  SIERRA_WHATSAPP_DISPATCHER_MANIFEST,
  runSierraWhatsappDispatcherSkill,
} from '@/lib/openclaw/skills/sierra-whatsapp-dispatcher';
import {
  SIERRA_CEO_ANALYST_MANIFEST,
  runSierraCeoAnalystCommandSkill,
  runSierraCeoAnalystSkill,
} from '@/lib/openclaw/skills/sierra-ceo-analyst';

export const OPENCLAW_COO_SKILL_MANIFESTS: readonly OpenClawSkillManifest[] = [
  SIERRA_OPS_WATCHDOG_MANIFEST,
  SIERRA_CODE_GUARDIAN_MANIFEST,
  SIERRA_SUPER_BROKER_MANIFEST,
  SIERRA_BROKER_MATCHMAKER_MANIFEST,
  SIERRA_CREATIVE_DISPATCHER_MANIFEST,
  SIERRA_CEO_ANALYST_MANIFEST,
  SIERRA_WHATSAPP_DISPATCHER_MANIFEST,
] as const;

export const OPENCLAW_COO_SKILL_IDS = OPENCLAW_COO_SKILL_MANIFESTS.map((m) => m.id);

export function getOpenClawSkillManifest(skillId: string): OpenClawSkillManifest | null {
  return OPENCLAW_COO_SKILL_MANIFESTS.find((m) => m.id === skillId) ?? null;
}

export {
  SIERRA_OPS_WATCHDOG_MANIFEST,
  SIERRA_CODE_GUARDIAN_MANIFEST,
  SIERRA_SUPER_BROKER_MANIFEST,
  SIERRA_BROKER_MATCHMAKER_MANIFEST,
  SIERRA_CREATIVE_DISPATCHER_MANIFEST,
  SIERRA_CEO_ANALYST_MANIFEST,
  SIERRA_WHATSAPP_DISPATCHER_MANIFEST,
  runSierraOpsWatchdogSkill,
  runSierraCodeGuardianSkill,
  runSierraSuperBrokerSkill,
  runSierraBrokerMatchmakerSkill,
  runSierraCreativeDispatcherSkill,
  runSierraCeoAnalystSkill,
  runSierraCeoAnalystCommandSkill,
  runSierraWhatsappDispatcherSkill,
};

export type { OpenClawSkillManifest };
