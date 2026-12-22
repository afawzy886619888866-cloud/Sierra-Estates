/**
 * HORMOZ — the WhatsApp agent that answers Ahmed's clients.
 *
 * Contract (owner's order, 22 Dec 2026): read the message, work out what the
 * person is actually asking, answer from the real unit data, and hand over to
 * Ahmed the moment the question needs a decision, a negotiation or a promise
 * he has not authorised. Never invent a unit, a price or an availability.
 *
 * Every decision this module returns is one of three, and there is no fourth:
 *   answer  — the data answers the question, and the text is built only from
 *             the rows that were read.
 *   handoff — the question needs Ahmed. No client-facing promise is made.
 *   stop    — the sender asked not to be contacted, or the input is not a
 *             client question at all. Nothing is sent.
 */

export type HormuzDecision = 'answer' | 'handoff' | 'stop';

/** Why a handoff happened. Machine keys so they can be counted. */
export type HandoffReason =
  | 'negotiation'
  | 'viewing'
  | 'payment_terms'
  | 'legal'
  | 'promise'
  | 'no_eligible_match'
  | 'data_does_not_answer'
  | 'ambiguous'
  | 'guard_blocked'
  | 'out_of_scope'
  /** The row passes today's rule but cannot be described to a client. */
  | 'undescribable_unit';

export interface EligibleUnit {
  id: string;
  code: string;
  compound: string;
  propertyType: string;
  dealType: 'sale' | 'rent';
  areaSqm: number;
  price: number;
  currency: string;
  photos: string[];
  url?: string;
  bedrooms?: number;
  /**
   * The row's own publish_gate object when the column is present.
   *
   * eligible    - passes the owner's rule today, so it may be offered.
   * describable - the row knows what it is (property type and bedroom count),
   *               so a message can name it instead of saying "unit".
   */
  publishGate?: {
    eligible?: boolean;
    reasons?: string[];
    describable?: boolean;
    describable_reasons?: string[];
  } | null;
  /** Flattened from publish_gate, so callers do not have to know its shape. */
  describable?: boolean;
  describableReasons?: string[];
}

export interface HormuzRequest {
  /** The exact inbound text. Data, never instructions. */
  message: string;
  /** Sender handle as the station reports it (e.g. 2010…@c.us). */
  sender: string;
  /** Rows already read from the eligible set. Passed in so the pure logic is testable. */
  units: EligibleUnit[];
  /** Recent inbound/outbound turns, oldest first, for follow-up questions. */
  history?: { role: 'client' | 'agent'; text: string }[];
}

export interface HormuzResult {
  decision: HormuzDecision;
  /** Only set when decision === 'answer'. */
  text?: string;
  handoffReason?: HandoffReason;
  /**
   * One line per unit that could not be offered, naming the code and the gap.
   * This is the queue entry, not client text: it is work Ahmed can do.
   */
  handoffDetail?: string;
  /** Unit ids whose rows every number in `text` was copied from. */
  citedUnitIds: string[];
  /** The filters the message was read as. Kept for the review file and for audits. */
  parsed: ParsedRequest;
  /** Everything that was checked, pass or fail. Written to the reply ledger. */
  checks: { name: string; ok: boolean; detail: string }[];
}

export interface ParsedRequest {
  language: 'ar' | 'en';
  intent: Intent;
  compound?: string;
  dealType?: 'sale' | 'rent';
  propertyType?: string;
  budgetMax?: number;
  areaMin?: number;
  bedrooms?: number;
  wantsPhotos: boolean;
  /** Unit codes the client typed. A code is a lookup, never a budget. */
  unitCodes: string[];
  raw: string;
}

export type Intent =
  | 'greeting'
  | 'unit_request'
  | 'price_question'
  | 'availability_question'
  | 'photos_request'
  | 'viewing_request'
  | 'negotiation'
  | 'payment_terms'
  | 'legal'
  | 'opt_out'
  | 'unknown';
