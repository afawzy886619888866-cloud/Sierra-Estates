/**
 * Where a public payload is allowed to put a unit's pin.
 *
 * WHY (2026-12-31). /api/inventory answered 200 with no auth and carried each
 * unit's exact `lat`/`lng`. An exact coordinate on a unit points at the owner's
 * building, and the owner's rule is that owner data never leaves the building.
 * The page needs a pin - the map has to land in the right compound - so the pin
 * stays and the precision goes.
 *
 * The grid is 0.002 degrees, which is 222 m north-south and 193 m east-west at
 * Cairo's latitude. That is the "roughly 200 metres" the decision asked for: a
 * pin inside its compound, and nobody able to walk to a door from it. It is a
 * snap to a grid rather than jitter, so the same unit always lands in the same
 * place and a client cannot average repeated reads back to the true point.
 *
 * A missing coordinate stays 0, which is the "no pin" value this codebase
 * already uses everywhere (unit-score.ts tests `lat !== 0 || lng !== 0`), so a
 * consumer that knew how to read a missing pin before still does. 0 is never
 * snapped: a grid point off the coast of Africa would be a pin that lies.
 */

/** Degrees between public grid points. ~222 m N-S, ~193 m E-W at 30°N. */
export const PUBLIC_PIN_STEP_DEG = 0.002;

function snap(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const snapped = Math.round(value / PUBLIC_PIN_STEP_DEG) * PUBLIC_PIN_STEP_DEG;
  // Two decimals of a 0.002 grid is exact in binary floating point terms here;
  // toFixed keeps the JSON from carrying 30.100000000000005.
  return Number(snapped.toFixed(6));
}

/**
 * The public pin for a unit. A coordinate the row does not have comes back as
 * 0, the existing "no pin" value, and half a pin is no pin at all: without both
 * numbers a map cannot place it.
 */
export function publicPin(
  lat: number | null | undefined,
  lng: number | null | undefined,
): { lat: number; lng: number } {
  const a = typeof lat === 'number' ? snap(lat) : 0;
  const b = typeof lng === 'number' ? snap(lng) : 0;
  if (a === 0 || b === 0) return { lat: 0, lng: 0 };
  return { lat: a, lng: b };
}
