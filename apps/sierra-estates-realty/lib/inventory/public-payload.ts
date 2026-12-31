/**
 * What a public inventory payload is allowed to carry.
 *
 * WHY (2026-12-31). /api/inventory answered 200 with no auth and returned, per
 * unit, the staff member's name (`agent`), the sheet's raw location string
 * (`rawLocation`), the staff moderation switch (`publishToClient`) and the
 * exact coordinate. The owner's rule is that owner data never leaves the
 * building, and none of those four is listing data a buyer asked for:
 *
 *   - `agent` is staff. The site says "call an advisor"; it does not name who.
 *   - `rawLocation` is the sheet's own text, unscrubbed and unneeded - `location`
 *     and `zone` are the resolved values the page prints.
 *   - `publishToClient` is a moderation switch. Once the row is in a public
 *     payload the switch has already been applied; carrying it tells the world
 *     which units staff have switched off.
 *   - the exact `lat`/`lng` points at the owner's building. public-geo.ts snaps
 *     it to a ~200 m grid so the map still works and the door cannot be found.
 *
 * `aiFairPrice` STAYS. It is the product - the one judgement about price that
 * nobody else on this market publishes - not a leak.
 *
 * `segment` also stays for now, and that is a deliberate exception to report
 * rather than a field I forgot: the map's segment filter reads it per unit
 * (components/site/ListingNetMap.tsx), and the properties page uses it to keep
 * direct-owner units off the public list. Removing it needs those two moved to
 * the server first. See the PR body.
 */

import { publicPin } from '@/lib/inventory/public-geo';

/** Fields that must never reach a public response, whatever the shape. */
const PRIVATE_FIELDS = ['agent', 'agentName', 'rawLocation', 'publishToClient'] as const;

/** The two spellings of a coordinate a payload may use. */
const COORDINATE_PAIRS = [['lat', 'lng'], ['latitude', 'longitude']] as const;

/**
 * The public copy of one unit: the private fields removed, the pin snapped.
 *
 * Applied at the boundary - the last step before a response is serialised - so
 * the code that filters and pages still sees the fields it needs.
 */
export function toPublicRecord<T extends Record<string, unknown>>(record: T): T {
  const copy: Record<string, unknown> = { ...record };
  for (const field of PRIVATE_FIELDS) delete copy[field];
  for (const [latKey, lngKey] of COORDINATE_PAIRS) {
    if (!(latKey in copy) && !(lngKey in copy)) continue;
    const pin = publicPin(copy[latKey] as number | undefined, copy[lngKey] as number | undefined);
    copy[latKey] = pin.lat;
    copy[lngKey] = pin.lng;
  }
  return copy as T;
}

/** The same rule for the inventory unit shape. */
export function toPublicUnit<T extends Record<string, unknown>>(unit: T): T {
  return toPublicRecord(unit);
}
