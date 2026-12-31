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
] as const;

export const OPENCLAW_COO_SKILL_IDS = OPENCLAW_COO_SKILL_MANIFESTS.map((m) => m.id);

/**
 * The admin-facing skills, which are not COO roles.
 *
 * WHY a second registry (2026-12-31): the six above are the COO's roles, and the
 * app states that count in its own tests and in its own words ("4 roles + 6
 * skills"). The WhatsApp dispatcher is a skill the owner runs, not a role the COO
 * fills, so it is registered here rather than by making the six into seven.
 */
export const OPENCLAW_ADMIN_SKILL_MANIFESTS: readonly OpenClawSkillManifest[] = [
  SIERRA_WHATSAPP_DISPATCHER_MANIFEST,
] as const;

/** Every skill this build knows, COO roles first. Discovery resolves against this. */
export const OPENCLAW_ALL_SKILL_MANIFESTS: readonly OpenClawSkillManifest[] = [
  ...OPENCLAW_COO_SKILL_MANIFESTS,
  ...OPENCLAW_ADMIN_SKILL_MANIFESTS,
] as const;

export const OPENCLAW_SKILL_IDS = OPENCLAW_ALL_SKILL_MANIFESTS.map((m) => m.id);

export function getOpenClawSkillManifest(skillId: string): OpenClawSkillManifest | null {
  return OPENCLAW_ALL_SKILL_MANIFESTS.find((m) => m.id === skillId) ?? null;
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
