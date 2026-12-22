/**
 * The last thing that runs before words leave the building.
 *
 * It does not trust the composer. It reads the finished text and asks, for
 * every number in it: which row did this come from? If any number cannot be
 * traced to a row that was actually read, the reply does not go out, whatever
 * the reason it appeared. That is the rule the owner set in one sentence —
 * never invent a unit, a price or an availability — turned into something that
 * fails closed instead of something we remember to check.
 */

import type { EligibleUnit } from './types';
import { numbersIn } from './normalize';

export interface GroundingResult {
  grounded: boolean;
  untraced: number[];
  detail: string;
}

/** Every number a row legitimately contributes to a reply. */
function rowNumbers(unit: EligibleUnit): number[] {
  const nums: number[] = [];
  if (unit.price > 0) nums.push(unit.price);
  if (unit.areaSqm > 0) nums.push(unit.areaSqm);
  if (unit.bedrooms) nums.push(unit.bedrooms);
  // A code is data: its digits are allowed to appear verbatim.
  for (const n of numbersIn(unit.code)) nums.push(n);
  for (const photo of unit.photos) for (const n of numbersIn(photo)) nums.push(n);
  if (unit.url) for (const n of numbersIn(unit.url)) nums.push(n);
  return nums;
}

/**
 * @param text  the exact words about to be sent
 * @param units the rows the reply claims to be built from
 * @param allowed small numbers the layout itself contributes (list indices)
 */
export function checkGrounded(text: string, units: EligibleUnit[], allowed: number[] = [1, 2, 3]): GroundingResult {
  const permitted = new Set<number>([...allowed, ...units.flatMap(rowNumbers)]);
  const untraced = numbersIn(text).filter((n) => !permitted.has(n));

  if (untraced.length > 0) {
    return {
      grounded: false,
      untraced,
      detail: `numbers in the reply that no row contains: ${untraced.join(', ')}`,
    };
  }
  return { grounded: true, untraced: [], detail: `${numbersIn(text).length} numbers, all traced to ${units.length} row(s)` };
}

/**
 * A filter is not an understanding.
 *
 * If the client named places, the reply must offer something in one of them.
 * This is the check that would have caught the worst reply of the day: a client
 * asked for four compounds in New Cairo and was offered apartments in 6th of
 * October, and every number in that reply was real.
 */
export function checkNamedPlaces(named: string[], offered: string[]): { ok: boolean; detail: string } {
  if (named.length === 0) return { ok: true, detail: 'the client named no place' };
  const offeredText = offered.map((c) => c.toLowerCase());
  const hit = named.some((n) => offeredText.some((o) => o.includes(n) || n.includes(o)));
  return hit
    ? { ok: true, detail: `offers one of the places named: ${named.join(', ')}` }
    : { ok: false, detail: `the client named ${named.join(', ')} and the reply offers ${offered.join(', ') || 'nothing'}` };
}

/**
 * A cited unit must be one of the rows that was read. Catches the case where
 * a code is remembered from an earlier conversation rather than read now.
 */
export function checkCitations(text: string, units: EligibleUnit[]): { ok: boolean; detail: string } {
  const codes = units.map((u) => u.code).filter(Boolean);
  const cited = codes.filter((c) => text.includes(c));
  const looksLikeCode = /[A-Z]{2,}-[A-Z0-9-]{3,}/.exec(text);
  if (looksLikeCode && !codes.includes(looksLikeCode[0])) {
    return { ok: false, detail: `reply cites ${looksLikeCode[0]}, which is not one of the rows read` };
  }
  return { ok: true, detail: cited.length ? `cites ${cited.length} read row(s)` : 'cites no unit code' };
}
