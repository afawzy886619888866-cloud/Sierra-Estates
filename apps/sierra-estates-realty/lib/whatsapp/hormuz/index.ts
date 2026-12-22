/**
 * HORMOZ — entry point.
 *
 * One function, three possible outcomes, and a record of everything it
 * checked. The caller (the WhatsApp webhook) decides what to do with the
 * outcome; this module never sends anything itself.
 */

import type { EligibleUnit, HandoffReason, HormuzRequest, HormuzResult } from './types';
import { looksLikeInstruction, parseRequest } from './intent';
import { composeAnswer, composeHolding, selectUnits } from './compose';
import { checkCitations, checkGrounded } from './guard';

export type * from './types';
export { parseRequest } from './intent';
export { composeAnswer, composeHolding, priceText, formatPrice } from './compose';
export { checkGrounded, checkCitations } from './guard';

const HANDOFF_BY_INTENT: Partial<Record<string, HandoffReason>> = {
  negotiation: 'negotiation',
  viewing_request: 'viewing',
  payment_terms: 'payment_terms',
  legal: 'legal',
};

/** Unit codes the agent itself put in front of this client earlier, matched to rows read now. */
function referencedFromHistory(req: HormuzRequest): EligibleUnit[] {
  const turns = req.history ?? [];
  const lastAgent = [...turns].reverse().find((t) => t.role === 'agent');
  if (!lastAgent) return [];
  return req.units.filter((u) => u.code && lastAgent.text.includes(u.code));
}

export function answerClientMessage(req: HormuzRequest): HormuzResult {
  const checks: HormuzResult['checks'] = [];
  const parsed = parseRequest(req.message, req.units);
  checks.push({ name: 'intent', ok: true, detail: parsed.intent });

  // 1. Stop requests are absolute and are not answered.
  if (parsed.intent === 'opt_out') {
    return { decision: 'stop', citedUnitIds: [], parsed, checks };
  }

  // 1b. An instruction aimed at the agent or at someone else is data, not an
  //     order. It is not executed and it is not answered from whatever row
  //     happens to match a number inside it.
  if (looksLikeInstruction(req.message)) {
    checks.push({ name: 'instruction', ok: false, detail: 'the message tells the agent to do something; treated as data' });
    return { decision: 'handoff', handoffReason: 'out_of_scope', text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
  }

  // 2. Decision-shaped questions go to Ahmed, before any data is read.
  const handoff = HANDOFF_BY_INTENT[parsed.intent];
  if (handoff) {
    checks.push({ name: 'needs_human', ok: true, detail: `intent ${parsed.intent} is not the agent's to answer` });
    return { decision: 'handoff', handoffReason: handoff, text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
  }

  // 3. A greeting on its own gets a short holding reply, not an inventory dump.
  if (parsed.intent === 'greeting') {
    return { decision: 'handoff', handoffReason: 'ambiguous', text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
  }

  // 4. Photos and videos are not sent by this agent yet, so asking for them
  //    hands over. Promising to send them and not sending is worse than a
  //    handoff, and sending media is a capability Ahmed has not approved.
  if (parsed.intent === 'photos_request') {
    checks.push({ name: 'media', ok: false, detail: 'media sending is not part of this agent yet' });
    return { decision: 'handoff', handoffReason: 'out_of_scope', text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
  }

  // 5. Anything the reader did not recognise hands over rather than guesses.
  const answerable = ['unit_request', 'price_question', 'availability_question'].includes(parsed.intent);
  if (!answerable) {
    checks.push({ name: 'understood', ok: false, detail: `unrecognised message: "${req.message.slice(0, 80)}"` });
    return { decision: 'handoff', handoffReason: 'data_does_not_answer', text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
  }

  // 5b. The client named a unit code. That is a lookup: match it or hand over.
  //     Never answer a lookup with a generic list - that was the first wrong
  //     reply this agent produced.
  if (parsed.unitCodes.length > 0) {
    const byCode = req.units.filter((u) =>
      parsed.unitCodes.some((c) => u.code.toLowerCase() === c.toLowerCase() || u.code.toLowerCase().includes(c.toLowerCase())),
    );
    checks.push({ name: 'code_lookup', ok: byCode.length > 0, detail: `${parsed.unitCodes.join(', ')} -> ${byCode.length} eligible row(s)` });
    if (byCode.length === 0) {
      return { decision: 'handoff', handoffReason: 'no_eligible_match', text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
    }
    const text = composeAnswer(byCode.slice(0, 3), parsed);
    const grounded = checkGrounded(text, byCode);
    checks.push({ name: 'grounded', ok: grounded.grounded, detail: grounded.detail });
    if (!grounded.grounded) {
      return { decision: 'handoff', handoffReason: 'guard_blocked', text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
    }
    return { decision: 'answer', text, citedUnitIds: byCode.map((u) => u.id), parsed, checks };
  }

  // 6. A question about "this unit" with nothing to point at is ambiguous.
  //    The only thing that can resolve it is a unit code the agent already
  //    showed in this conversation, read from the history, never remembered.
  const hasFilters = Boolean(parsed.compound || parsed.dealType || parsed.propertyType || parsed.budgetMax || parsed.areaMin || parsed.bedrooms);
  const referenced = hasFilters ? [] : referencedFromHistory(req);
  if (!hasFilters && referenced.length === 0) {
    checks.push({ name: 'referent', ok: false, detail: 'no compound, budget or unit named, and nothing shown earlier in the conversation' });
    return { decision: 'handoff', handoffReason: 'ambiguous', text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
  }

  // 7. Read the eligible set, strictly.
  const candidates = referenced.length > 0 ? referenced : selectUnits(req.units, parsed);
  checks.push({ name: 'eligible_match', ok: candidates.length > 0, detail: `${candidates.length} eligible row(s) match` });
  if (candidates.length === 0) {
    return { decision: 'handoff', handoffReason: 'no_eligible_match', text: composeHolding(parsed), citedUnitIds: [], parsed, checks };
  }

  // 8. Compose, then verify the words against the rows.
  const text = composeAnswer(candidates, parsed);
  const grounded = checkGrounded(text, candidates);
  checks.push({ name: 'grounded', ok: grounded.grounded, detail: grounded.detail });
  const citations = checkCitations(text, candidates);
  checks.push({ name: 'citations', ok: citations.ok, detail: citations.detail });

  if (!grounded.grounded || !citations.ok) {
    // Fail closed. A blocked reply is a handoff with the reason attached, never
    // a slightly-wrong message to a client.
    return {
      decision: 'handoff',
      handoffReason: 'guard_blocked',
      text: composeHolding(parsed),
      citedUnitIds: [],
      parsed,
      checks,
    };
  }

  return {
    decision: 'answer',
    text,
    citedUnitIds: candidates.map((u) => u.id),
    parsed,
    checks,
  };
}
