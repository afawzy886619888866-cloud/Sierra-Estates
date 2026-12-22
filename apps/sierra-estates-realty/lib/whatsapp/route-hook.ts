import 'server-only';

/**
 * The seam between the WhatsApp webhook and Hormuz.
 *
 * Three modes, set by HORMUZ_MODE, and the default is the one that cannot
 * reach a client:
 *
 *   off    (default) Hormuz is not called at all.
 *   shadow           Hormuz is called, its decision and reply are recorded on
 *                    the webhook response and in the activity journal, and the
 *                    existing reply path is left exactly as it is. This is how
 *                    a reply is observed on real traffic without a client
 *                    seeing it.
 *   live             Hormuz answers. A handoff records the reason, notifies
 *                    the owner, and sends the client one short holding line.
 *
 * Nothing flips to `live` before Ahmed has read twenty real replies.
 */

import { recordActivity } from '@/lib/server/activity-journal';
import { answerClientMessage } from './hormuz';
import type { HormuzResult } from './hormuz/types';
import { readEligibleUnits } from './hormuz/eligible-units';

export type HormuzMode = 'off' | 'shadow' | 'live';

export function hormuzMode(): HormuzMode {
  const raw = (process.env.HORMUZ_MODE || 'off').toLowerCase();
  return raw === 'live' || raw === 'shadow' ? raw : 'off';
}

export interface HormuzRun {
  mode: HormuzMode;
  result: HormuzResult;
}

/**
 * Run Hormuz for one inbound DM. Never throws: a failure here must not take
 * the webhook down, and it must not silently turn into an invented reply.
 */
export async function runHormuz(params: {
  message: string;
  sender: string;
  history?: { role: 'client' | 'agent'; text: string }[];
}): Promise<HormuzRun | null> {
  const mode = hormuzMode();
  if (mode === 'off') return null;

  try {
    const units = await readEligibleUnits();
    const result = answerClientMessage({
      message: params.message,
      sender: params.sender,
      units,
      history: params.history,
    });

    await recordActivity({
      kind: 'reply',
      summary: `Hormuz ${result.decision}${result.handoffReason ? ` (${result.handoffReason})` : ''}`,
      channel: 'whatsapp',
      actor: 'hormuz',
      entity: 'client',
      entityId: params.sender,
      details: {
        mode,
        decision: result.decision,
        handoffReason: result.handoffReason ?? null,
        citedUnitIds: result.citedUnitIds,
        parsed: result.parsed,
        checks: result.checks,
      },
      source: 'lib/whatsapp/route-hook',
    }).catch(() => undefined);

    return { mode, result };
  } catch (err) {
    // Fail closed: an error is a handoff, never a guess and never silence.
    console.error('[Hormuz] failed to produce a reply:', err);
    return {
      mode,
      result: {
        decision: 'handoff',
        handoffReason: 'guard_blocked',
        citedUnitIds: [],
        parsed: { language: 'ar', intent: 'unknown', wantsPhotos: false, unitCodes: [], raw: params.message },
        checks: [{ name: 'runtime', ok: false, detail: String(err).slice(0, 300) }],
      },
    };
  }
}

/**
 * What the client sees when Hormuz hands over. One line, no promise beyond a
 * follow-up, and nothing about a unit.
 */
export function handoffText(language: 'ar' | 'en'): string {
  return language === 'ar'
    ? 'تمام يا فندم، هستأكد من الحاجة دي وأرد عليك.'
    : 'Thank you, let me confirm that and come back to you.';
}
