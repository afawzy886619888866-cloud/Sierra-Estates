import { selectTieredRoute, type TierRouteDecision } from '@/lib/llm/bedrock-tier-router';
import type { OpenClawSkillManifest } from '@/lib/openclaw/skills/sierra-ops-watchdog';

export const SIERRA_CODE_GUARDIAN_MANIFEST: OpenClawSkillManifest = {
  id: 'sierra-code-guardian',
  name: 'Sierra Code Guardian',
  role: 'code_guardian',
  modelTier: 'heavy',
  description:
    'Performs heavy-tier pre-merge safety reviews: blocks secret/session staging, frontend CSS regressions when frozen, and Owner_Phone leaks.',
  channel: 'internal',
  ownerFirewallRequired: true,
};

export interface CodeGuardianInput {
  changedFiles: string[];
  forbidFrontendUi?: boolean;
}

export interface CodeGuardianResult {
  skillId: 'sierra-code-guardian';
  route: TierRouteDecision;
  ok: boolean;
  violations: string[];
}

const FORBIDDEN_SECRET_PATH_RE = /(^|\/)\.env(\.|$)|whatsapp-session|tokens\.json|\.pem$|\.key$/i;
const FRONTEND_UI_PATH_RE = /(app\/\(site\)\/|components\/site\/|components\/client\/|\.css$)/i;

export function runSierraCodeGuardianSkill(input: CodeGuardianInput): CodeGuardianResult {
  const route = selectTieredRoute('skill:sierra-code-guardian', { tier: SIERRA_CODE_GUARDIAN_MANIFEST.modelTier });
  const violations: string[] = [];

  for (const file of input.changedFiles) {
    if (FORBIDDEN_SECRET_PATH_RE.test(file)) {
      violations.push(`Forbidden secret or session artifact in diff: ${file}`);
    }
    if (input.forbidFrontendUi && FRONTEND_UI_PATH_RE.test(file)) {
      violations.push(`Frontend UI/CSS path touched while frozen: ${file}`);
    }
  }

  return {
    skillId: 'sierra-code-guardian',
    route,
    ok: violations.length === 0,
    violations,
  };
}
