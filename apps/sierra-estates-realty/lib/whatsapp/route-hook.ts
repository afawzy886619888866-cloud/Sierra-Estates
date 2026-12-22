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

/**
 * Live needs two keys, not one.
 *
 * HORMUZ_MODE=live alone is not enough to reach a client: HORMUZ_LIVE_APPROVED
 * must also be set, and it is set by a person after Ahmed has read the twenty
 * replies. One environment variable is too easy to leave behind after a test -
 * and a flag left on is indistinguishable from a decision, which is how an
 * agent ends up talking to clients nobody approved it for.
 */
export function hormuzMode(): HormuzMode {
  const raw = (process.env.HORMUZ_MODE || 'off').toLowerCase();
  const approved = (process.env.HORMUZ_LIVE_APPROVED || '').trim() === '1';
  if (raw === 'live') return approved ? 'live' : 'shadow';
  return raw === 'shadow' ? 'shadow' : 'off';
}

/**
 * Does the configured WhatsApp gateway actually answer?
 *
 * This exists because of the failure mode that costs the most and shows the
 * least: WHATSAPP_API_URL pointing at a station that is not there. The sender
 * chain then degrades to its simulation provider, the send "succeeds", the
 * response says dispatched, and no client received anything. A reply that was
 * simulated must be impossible to mistake for one that was sent, so live mode
 * refuses to run when the gateway does not answer.
 */
export async function gatewayReachable(): Promise<{ ok: boolean; detail: string }> {
  const base = (process.env.WHATSAPP_API_URL || '').replace(/\/+$/, '');
  if (!base) return { ok: false, detail: 'WHATSAPP_API_URL is not set, so no reply can leave' };
  try {
    const res = await fetch(`${base}/api/sessions`, {
      headers: { 'X-API-Key': process.env.WHATSAPP_API_TOKEN || process.env.OPENWA_ADMIN_API_KEY || '' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { ok: false, detail: `${base}/api/sessions answered HTTP ${res.status}` };
    const sessions = (await res.json().catch(() => null)) as unknown;
    const list = Array.isArray(sessions) ? sessions : (sessions as any)?.sessions;
    const ready = Array.isArray(list)
      ? list.filter((s: any) => String(s?.status || s?.state || '').toUpperCase().includes('READY')).length
      : 0;
    if (ready === 0) return { ok: false, detail: `${base} answers but no line is READY` };
    return { ok: true, detail: `${ready} line(s) READY` };
  } catch (err) {
    return { ok: false, detail: `gateway unreachable: ${String(err).slice(0, 200)}` };
  }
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
  let mode = hormuzMode();
  if (mode === 'off') return null;

  try {
    if (mode === 'live') {
      const gw = await gatewayReachable();
      if (!gw.ok) {
        await recordActivity({
          kind: 'reply',
          summary: 'Hormuz live blocked: WhatsApp gateway not reachable',
          channel: 'whatsapp',
          actor: 'hormuz',
          entity: 'system',
          details: { detail: gw.detail, sender: params.sender },
          source: 'lib/whatsapp/route-hook',
        }).catch(() => undefined);
        console.error('[Hormuz] live mode refused: ' + gw.detail);
        mode = 'shadow';
      }
    }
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
