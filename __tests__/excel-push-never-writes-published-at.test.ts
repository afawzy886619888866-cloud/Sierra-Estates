/**
 * The excel push must not author published_at.
 *
 * WHY (2027-01-01). `published_at` is the date a card prints and one of the two
 * anchors the freshness window counts from (lib/inventory/freshness.ts). It had
 * two writers: the publish gate, which stamps it once when a row first becomes
 * client-visible (`new.published_at := coalesce(new.published_at, now())`), and
 * this push, which wrote `isPublish ? now() : null` on every upsert keyed on
 * ref_id.
 *
 * The push always won where it ran, because an upsert overwrites what the gate
 * set. So for its book the column meant "the moment this file was imported", and
 * any row the sheet did not read as publishable had a real date erased. Measured
 * on 1 Jan 2027: 233 rows shared one timestamp across six creation days and three
 * sync sources, and 440 of the 790 dated rows were REVIEW_REQUIRED, carrying a
 * "published" date while not being publishable at all.
 *
 * The rule this pins: the gate is the only author. An import that can overwrite
 * or null the date is a second, quieter author of the same fact.
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { toListing } from '../scripts/sync-inventory-excel-supabase.mjs';

const SCRIPT = path.join(process.cwd(), 'scripts', 'sync-inventory-excel-supabase.mjs');

const baseRow = {
  'Unit Code': 'TEST-UNIT-1',
  Compound: 'Al Rehab',
  'Deal Type': 'Resale',
  'Price (EGP)': 4_500_000,
  'Area (sqm)': 180,
  Bedrooms: 3,
  Phone: '01000000000',
};

describe('the excel push and published_at', () => {
  it('does not write published_at for a row the sheet reads as publishable', () => {
    const listing = toListing({ ...baseRow, Availability: 'Available' });
    expect('published_at' in listing).toBe(false);
  });

  it('does not write published_at for a row the sheet reads as not available', () => {
    const listing = toListing({ ...baseRow, Availability: 'Not Available' });
    expect('published_at' in listing).toBe(false);
  });

  it('carries no published_at assignment in its payload at all', () => {
    const source = fs.readFileSync(SCRIPT, 'utf8');
    // A payload key would be written as `published_at:` on its own line. The
    // comment above the removed line names the column, which is why this looks
    // for the assignment shape and not for the word.
    expect(source).not.toMatch(/^\s*published_at\s*:/m);
  });
});
