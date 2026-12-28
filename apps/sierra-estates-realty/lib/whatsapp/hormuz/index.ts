/**
 * HORMOZ — entry point.
 *
 * One function, three possible outcomes, and a record of everything it
 * checked. The caller (the WhatsApp webhook) decides what to do with the
 * outcome; this module never sends anything itself.
 */

import type { EligibleUnit, HandoffReason, HormuzRequest, HormuzResult, ParsedRequest } from './types';
import { looksLikeInstruction, mentionsCairoPlaza, namedCompounds, parseRequest } from './intent';
import { composeAnswer, composeHolding, selectUnits } from './compose';
import { holdingFor } from './holding-copy';
import { checkCitations, checkGrounded, checkNamedPlaces } from './guard';
import { CAIRO_PLAZA_DISCLAIMER_AR, withCairoPlazaNotice } from '@/lib/server/cairo-plaza-notice';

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

/**
 * A branch is not an exemption.
 *
 * Cairo Plaza carries a notice that the listing requires on every reply, and
 * the way that notice goes missing is always the same: a new branch returns
 * early and nobody notices it skipped the step. So the notice is applied once,
 * outside every branch, by the only exported entry point. A branch can return
 * whatever it likes; it cannot return without the notice.
 */
export function answerClientMessage(req: HormuzRequest): HormuzResult {
  const result = decide(req);
  if (!mentionsCairoPlaza(req.message)) return result;
  const text = result.text ?? '';
  const present = text.includes(CAIRO_PLAZA_DISCLAIMER_AR.slice(0, 60));
  const checks: HormuzResult['checks'] = [
    ...result.checks,
    { name: 'required_notice', ok: true, detail: present ? 'carried by the branch' : 'appended after the branch returned' },
  ];
  return { ...result, text: present ? text : withCairoPlazaNotice(text), checks };
}

/**
 * The gate's verdict wins when the row carries one. When it does not, the row
 * still has to name what it is: a type and a bedroom count.
 */
function isDescribableUnit(u: EligibleUnit): boolean {
  if (u.describable === true) return true;
  if (u.describable === false) return false;
  const gate = u.publishGate;
  if (gate && typeof gate.describable === 'boolean') return gate.describable;
  return Boolean(u.propertyType && u.propertyType.trim()) && Number(u.bedrooms ?? 0) > 0;
}

/**
 * One line per unit code, with the gap. Capped, because a queue entry that
 * needs scrolling is not an entry.
 */
function describeGaps(units: EligibleUnit[], cap = 5): string {
  const lines = units.slice(0, cap).map((u) => {
    const gaps = u.describableReasons?.length
      ? u.describableReasons.join(', ')
      : [u.propertyType ? '' : 'no property type', Number(u.bedrooms ?? 0) > 0 ? '' : 'no bedroom count']
          .filter(Boolean)
          .join(', ');
    return `cannot describe ${u.code || u.id}: ${gaps || 'not describable'}`;
  });
  if (units.length > cap) lines.push(`and ${units.length - cap} more unit(s) with the same problem`);
  return lines.join('\n');
}

/**
 * The third option, built and left off.
 *
 * When a match exists but cannot be described, the client currently gets the
 * bare holding line. That wastes the one moment we have their attention. With
 * HORMUZ_OFFER_VIEWING_ON_HANDOVER=1 the holding line carries one qualifying
 * question instead. It is off by default because offering a viewing is the
 * owner's business decision, not a wording change: he has not said yes yet.
 */
function offerViewingOnHandover(): boolean {
  return process.env.HORMUZ_OFFER_VIEWING_ON_HANDOVER === '1';
}

function holdingWithOffer(parsed: ParsedRequest): string {
  const holding = holdingFor('out_of_scope', parsed.language);
  if (!offerViewingOnHandover()) return holding;
  return parsed.language === 'en'
    ? `${holding}\n\nThe unit is available. Would you like me to arrange a viewing, or send you the details first?`
    : `${holding}\n\nالوحدة متاحة. تحب أحجزلك معاينة، ولا أبعتهالك بالتفاصيل الأول؟`;
}

function decide(req: HormuzRequest): HormuzResult {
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
    return { decision: 'handoff', handoffReason: 'out_of_scope', text: holdingFor('out_of_scope', parsed.language), citedUnitIds: [], parsed, checks };
  }

  // 1c. Cairo Plaza is its own product with its own booking flow and its own
  //     mandatory notice. Hormuz does not answer it from New Cairo inventory.
  if (mentionsCairoPlaza(req.message)) {
    checks.push({ name: 'cairo_plaza', ok: false, detail: 'Cairo Plaza has its own booking flow; the agent does not answer it' });
    return { decision: 'handoff', handoffReason: 'out_of_scope', text: holdingFor('out_of_scope', parsed.language), citedUnitIds: [], parsed, checks };
  }

  // 2. Decision-shaped questions go to Ahmed, before any data is read.
  const handoff = HANDOFF_BY_INTENT[parsed.intent];
  if (handoff) {
    checks.push({ name: 'needs_human', ok: true, detail: `intent ${parsed.intent} is not the agent's to answer` });
    return { decision: 'handoff', handoffReason: handoff, text: holdingFor(handoff, parsed.language), citedUnitIds: [], parsed, checks };
  }

  // 3. A greeting on its own gets a short holding reply, not an inventory dump.
  if (parsed.intent === 'greeting') {
    return { decision: 'handoff', handoffReason: 'ambiguous', text: holdingFor('ambiguous', parsed.language), citedUnitIds: [], parsed, checks };
  }

  // 4. Photos and videos are not sent by this agent yet, so asking for them
  //    hands over. Promising to send them and not sending is worse than a
  //    handoff, and sending media is a capability Ahmed has not approved.
  if (parsed.intent === 'photos_request') {
    checks.push({ name: 'media', ok: false, detail: 'media sending is not part of this agent yet' });
    return { decision: 'handoff', handoffReason: 'out_of_scope', text: holdingFor('out_of_scope', parsed.language), citedUnitIds: [], parsed, checks };
  }

  // 5. Anything the reader did not recognise hands over rather than guesses.
  const answerable = ['unit_request', 'price_question', 'availability_question'].includes(parsed.intent);
  if (!answerable) {
    checks.push({ name: 'understood', ok: false, detail: `unrecognised message: "${req.message.slice(0, 80)}"` });
    return { decision: 'handoff', handoffReason: 'data_does_not_answer', text: holdingFor('data_does_not_answer', parsed.language), citedUnitIds: [], parsed, checks };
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
      return { decision: 'handoff', handoffReason: 'no_eligible_match', text: holdingFor('no_eligible_match', parsed.language), citedUnitIds: [], parsed, checks };
    }
    const text = composeAnswer(byCode.slice(0, 3), parsed);
    const grounded = checkGrounded(text, byCode);
    checks.push({ name: 'grounded', ok: grounded.grounded, detail: grounded.detail });
    if (!grounded.grounded) {
      return { decision: 'handoff', handoffReason: 'guard_blocked', text: holdingFor('guard_blocked', parsed.language), citedUnitIds: [], parsed, checks };
    }
    return { decision: 'answer', text, citedUnitIds: byCode.map((u) => u.id), parsed, checks };
  }

  // 6. A question about "this unit" with nothing to point at is ambiguous.
  //    The only thing that can resolve it is a unit code the agent already
  //    showed in this conversation, read from the history, never remembered.
  // A unit type or a deal type on its own is not an understanding. "عايز شقة"
  // and "فيه حاجة للإيجار؟" are real questions, but answering them with three
  // arbitrary units is not an answer - that produced a reply offering 6th of
  // October apartments to a client who named four compounds in New Cairo.
  // Answering needs a compound, a budget, an area or a bedroom count.
  const hasFilters = Boolean(parsed.compound || parsed.budgetMax || parsed.areaMin || parsed.bedrooms);
  const referenced = hasFilters ? [] : referencedFromHistory(req);
  if (!hasFilters && referenced.length === 0) {
    checks.push({ name: 'referent', ok: false, detail: 'no compound, budget or unit named, and nothing shown earlier in the conversation' });
    return { decision: 'handoff', handoffReason: 'ambiguous', text: holdingFor('ambiguous', parsed.language), citedUnitIds: [], parsed, checks };
  }

  // 7. Read the eligible set, strictly.
  const candidates = referenced.length > 0 ? referenced : selectUnits(req.units, parsed);
  checks.push({ name: 'eligible_match', ok: candidates.length > 0, detail: `${candidates.length} eligible row(s) match` });

  // 7b. A filter is not an understanding: if the client named places, the
  //     reply has to offer something in one of them. This runs before the
  //     empty-set return so the record says why the set was empty: because it
  //     held nothing in the place the client asked for, not because the table
  //     had nothing at all.
  const places = checkNamedPlaces(namedCompounds(req.message), candidates.map((u) => u.compound));
  checks.push({ name: 'named_places', ok: places.ok, detail: places.detail });
  // An empty match is not always an absence. Before calling it "nothing
  // there", check whether the place has rows we simply cannot describe: that
  // is a gap Ahmed can close, and the queue should say so instead of implying
  // the compound is empty.
  if (candidates.length === 0) {
    const samePlace = req.units.filter((u) => {
      if (parsed.compound && !u.compound.toLowerCase().includes(parsed.compound.toLowerCase())) return false;
      if (parsed.dealType && u.dealType !== parsed.dealType) return false;
      return true;
    });
    const gaps = samePlace.filter((u) => !isDescribableUnit(u));
    if (gaps.length > 0) {
      checks.push({ name: 'describable', ok: false, detail: `${gaps.length} row(s) match the place and none can be described` });
      return {
        decision: 'handoff',
        handoffReason: 'undescribable_unit',
        text: holdingWithOffer(parsed),
        handoffDetail: describeGaps(gaps),
        citedUnitIds: [],
        parsed,
        checks,
      };
    }
    return { decision: 'handoff', handoffReason: 'no_eligible_match', text: holdingFor('no_eligible_match', parsed.language), citedUnitIds: [], parsed, checks };
  }

  if (!places.ok) {
    return { decision: 'handoff', handoffReason: 'no_eligible_match', text: holdingFor('no_eligible_match', parsed.language), citedUnitIds: [], parsed, checks };
  }

  // 7c. A unit that cannot say what it is cannot be offered.
  //
  // Contract from the publish gate lane, 22 Dec: eligible means the owner's
  // rule passes today; describable means the row knows its own property type
  // and bedroom count. A match on an undescribable row is not a reply, it is
  // work for Ahmed: one line per code, naming the gap. Not an error, not a
  // silent skip, and never "unit" where it should say flat or villa.
  const describable = candidates.filter(isDescribableUnit);
  const undescribable = candidates.filter((u) => !isDescribableUnit(u));
  if (undescribable.length > 0) {
    checks.push({
      name: 'describable',
      ok: describable.length > 0,
      detail: `${describable.length} of ${candidates.length} can be described; ${undescribable.length} cannot`,
    });
  }
  if (describable.length === 0) {
    return {
      decision: 'handoff',
      handoffReason: 'undescribable_unit',
      // The client is still answered: silence looks like a dead line. The gap
      // goes to the queue, not to the client.
      text: holdingWithOffer(parsed),
      handoffDetail: describeGaps(undescribable),
      citedUnitIds: [],
      parsed,
      checks,
    };
  }

  // 8. Compose, then verify the words against the rows.
  const text = composeAnswer(describable, parsed);
  const grounded = checkGrounded(text, describable);
  checks.push({ name: 'grounded', ok: grounded.grounded, detail: grounded.detail });
  const citations = checkCitations(text, describable);
  checks.push({ name: 'citations', ok: citations.ok, detail: citations.detail });

  if (!grounded.grounded || !citations.ok) {
    // Fail closed. A blocked reply is a handoff with the reason attached, never
    // a slightly-wrong message to a client.
    return {
      decision: 'handoff',
      handoffReason: 'guard_blocked',
      text: holdingFor('guard_blocked', parsed.language),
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
