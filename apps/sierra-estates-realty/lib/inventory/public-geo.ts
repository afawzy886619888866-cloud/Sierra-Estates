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
 * A missing coordinate stays missing. A real 0,0 (which is the "no pin" value
 * throughout this codebase) is not snapped to a grid point in the Gulf of
 * Guinea.
 */

/** Degrees between public grid points. ~222 m N-S, ~193 m E-W at 30°N. */
export const PUBLIC_PIN_STEP_DEG = 0.002;

function snap(value: number): number | null {
  if (!Number.isFinite(value) || value === 0) return null;
  const snapped = Math.round(value / PUBLIC_PIN_STEP_DEG) * PUBLIC_PIN_STEP_DEG;
  // Two decimals of a 0.002 grid is exact in binary floating point terms here;
  // toFixed keeps the JSON from carrying 30.100000000000005.
  return Number(snapped.toFixed(6));
}

/**
 * The public pin for a unit. Returns null for a coordinate the row does not
 * have, so a consumer can tell "no pin" from "a pin at the origin".
 */
export function publicPin(
  lat: number | null | undefined,
  lng: number | null | undefined,
): { lat: number | null; lng: number | null } {
  const a = typeof lat === 'number' ? snap(lat) : null;
  const b = typeof lng === 'number' ? snap(lng) : null;
  // Half a pin is not a pin: without both, a map cannot place it.
  if (a === null || b === null) return { lat: null, lng: null };
  return { lat: a, lng: b };
}
