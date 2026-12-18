/**
 * Sierra Estates — Daily Brief: area resolution.
 * ─────────────────────────────────────────────────────────────────────────────
 * This module deliberately does NOT define a compound or area list.
 *
 * The system already has exactly one: the `compounds` table (name, zone) —
 * the list the public map, the inventory feed and the CRM all read, seeded from
 * the app's own SEED_COMPOUNDS (apps/sierra-estates-realty/lib/seed.ts) with the
 * zone vocabulary that table uses ("5th Settlement", "New Cairo", "Katameya",
 * "Mokattam", "Rehab", "Mostakbal", …). The brief reads it at run time.
 *
 * What is added here is name *resolution*, because listings carry free text:
 * "new-cairo", "Eastown Sodic", "Villete Sodic", "5th Settlement". The repo
 * already has a bilingual alias gazetteer for that —
 * workflows/lib/compound-canonical.js — so it is imported rather than
 * reimplemented. Anything neither source can place lands in an explicit
 * `unresolved` bucket and is counted as unresolved; it is never folded into a
 * nearby area.
 *
 * Priority areas: the owner named Fifth Settlement and New Cairo first. They are
 * matched against the zone values that already exist in the table, so no new
 * vocabulary is introduced. If the table ever renames a zone, the priority
 * match simply stops matching and the brief says so.
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveCanonicalCompound } = require('../../../workflows/lib/compound-canonical.js');

/** Zones the owner asks about first, in his order. Matched, never assumed. */
export const PRIORITY_ZONE_NAMES = ['5th Settlement', 'New Cairo'];

export const UNRESOLVED = 'unresolved';

/** Lower-case, strip direction marks and tatweel, collapse whitespace. */
export function normalize(value) {
  return String(value == null ? '' : value)
    .replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '')
    .replace(/\u0640/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Lower-case and drop everything that is not a letter or a digit. */
export function slug(value) {
  return normalize(value).replace(/[^a-z0-9\u0600-\u06ff]+/g, '');
}

/**
 * Build the resolver from the live compounds table.
 * @param {{name: string, zone: string}[]} compounds
 */
export function buildAreaIndex(compounds) {
  const byName = new Map();
  const bySlug = new Map();
  const zoneByKey = new Map();
  const compoundNames = [];

  for (const row of compounds || []) {
    const name = String(row.name || '').trim();
    const zone = String(row.zone || '').trim();
    if (!name) continue;
    const entry = { compound: name, zone: zone || null };
    byName.set(normalize(name), entry);
    bySlug.set(slug(name), entry);
    compoundNames.push({ key: normalize(name), entry });
    if (zone) zoneByKey.set(normalize(zone), zone);
  }
  compoundNames.sort((a, b) => b.key.length - a.key.length);

  /** Every zone the table actually knows, with how many compounds it holds. */
  const zones = new Map();
  for (const row of compounds || []) {
    const zone = String(row.zone || '').trim();
    if (!zone) continue;
    zones.set(zone, (zones.get(zone) || 0) + 1);
  }

  /**
   * Place one raw compound string.
   * Order: the row names an area → the row names a compound → the row is an
   * alias the repo gazetteer knows → slug → containment → unresolved.
   * @returns {{compound: string|null, zone: string|null, how: string}}
   */
  function resolve(raw) {
    const key = normalize(raw);
    if (!key) return { compound: null, zone: null, how: UNRESOLVED };

    /**
     * A compound whose name is also an area name is read as the area.
     * The table files the compound "New Cairo" under zone "5th Settlement"
     * (it is the city-wide bucket, not a Fifth Settlement compound), so a row
     * that says only "New Cairo" belongs to the New Cairo area. Where a name is
     * both, the row is naming an area and the area wins.
     */
    function finalize(candidate) {
      if (candidate.compound && zoneByKey.has(normalize(candidate.compound))) {
        return { compound: null, zone: zoneByKey.get(normalize(candidate.compound)), how: candidate.how };
      }
      return candidate;
    }

    // 1. The value names an area ("5th Settlement", "New Cairo").
    if (zoneByKey.has(key)) {
      return { compound: null, zone: zoneByKey.get(key), how: 'zone-name' };
    }

    // 2. The value is a compound the table knows, verbatim.
    if (byName.has(key)) {
      const hit = byName.get(key);
      return finalize({ compound: hit.compound, zone: hit.zone, how: 'compound-name' });
    }

    // 3. The repo gazetteer recognises it as an alias of a canonical compound.
    const canonical = resolveCanonicalCompound(raw);
    if (canonical) {
      const canonKey = normalize(canonical);
      if (byName.has(canonKey)) {
        const hit = byName.get(canonKey);
        return finalize({ compound: hit.compound, zone: hit.zone, how: 'gazetteer' });
      }
      // The gazetteer's catch-all bucket ("New Cairo (General)") matches the
      // table's own general compound once the qualifier is dropped.
      const stripped = canonKey.replace(/\s*\((general|new cairo|festival city)\)\s*$/, '');
      if (stripped && byName.has(stripped)) {
        const hit = byName.get(stripped);
        return finalize({ compound: hit.compound, zone: hit.zone, how: 'gazetteer' });
      }
    }

    // 4. Same name, different punctuation ("new-cairo" → "new cairo").
    if (bySlug.has(slug(raw))) {
      const hit = bySlug.get(slug(raw));
      return finalize({ compound: hit.compound, zone: hit.zone, how: 'slug' });
    }

    // 5. A longer listing string that contains a known compound name
    //    ("Villette Sodic" → "Villette"). Longest name wins, minimum 5 chars.
    for (const { key: nameKey, entry } of compoundNames) {
      if (nameKey.length >= 5 && key.includes(nameKey)) {
        return finalize({ compound: entry.compound, zone: entry.zone, how: 'contains' });
      }
    }

    return { compound: null, zone: null, how: UNRESOLVED };
  }

  /** Zones in report order: the owner's two first, then the rest by name. */
  function orderedZones() {
    const present = [...zones.keys()];
    const priority = PRIORITY_ZONE_NAMES.filter((z) =>
      present.some((p) => normalize(p) === normalize(z)),
    );
    const rest = present
      .filter((z) => !priority.some((p) => normalize(p) === normalize(z)))
      .sort((a, b) => a.localeCompare(b));
    return [...priority, ...rest];
  }

  return {
    resolve,
    zones,
    orderedZones,
    compoundCount: (compounds || []).length,
    priorityZones: orderedZones().slice(0, PRIORITY_ZONE_NAMES.length),
  };
}

/** Group `items` into zones. `keyOf` returns the raw area-ish string. */
export function groupByZone(items, index, keyOf) {
  const buckets = new Map();
  const push = (zone, item, how) => {
    const key = zone || UNRESOLVED;
    if (!buckets.has(key)) buckets.set(key, { zone: key, count: 0, compounds: new Map(), how: new Set() });
    const bucket = buckets.get(key);
    bucket.count += 1;
    bucket.how.add(how);
    const compound = item.__compound || null;
    if (compound) bucket.compounds.set(compound, (bucket.compounds.get(compound) || 0) + 1);
  };

  for (const item of items) {
    const raw = keyOf(item);
    const placed = index.resolve(raw);
    if (!placed.zone) {
      push(UNRESOLVED, { ...item, __compound: null }, placed.how);
      continue;
    }
    push(placed.zone, { ...item, __compound: placed.compound }, placed.how);
  }
  return buckets;
}
