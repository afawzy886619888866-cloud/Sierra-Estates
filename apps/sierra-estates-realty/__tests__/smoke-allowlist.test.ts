/**
 * Tests: the smoke gate's placeholder-price allowlist (2026-12-23).
 *
 * WHY. production-smoke turned red on five rows whose sale price sits in the
 * rent range. That is a data defect, and it was drowning the failures that do
 * mean something, so those five rows are now named in
 * scripts/ops/sierra/smoke-allowlist.json. An allowlist is only safe while it
 * stays narrow and legible: every entry has to name one row, say why, and carry
 * the date it was accepted. If the file drifts into a dumping ground - a
 * missing reason, a duplicate id, a date that is not a date - the smoke gate
 * quietly stops meaning anything, which is worse than the red it replaced.
 */
import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const ALLOWLIST = path.join(ROOT, 'scripts', 'ops', 'sierra', 'smoke-allowlist.json');
const SMOKE = path.join(ROOT, 'scripts', 'ops', 'sierra', 'smoke_production.sh');

type Entry = { id?: unknown; reason?: unknown; added?: unknown };

const parsed = JSON.parse(fs.readFileSync(ALLOWLIST, 'utf8')) as { placeholder_prices?: unknown };
const rows: Entry[] = Array.isArray(parsed.placeholder_prices) ? (parsed.placeholder_prices as Entry[]) : [];

describe('smoke allowlist: known-bad prices', () => {
  it('is read by the smoke script it exists for', () => {
    const script = fs.readFileSync(SMOKE, 'utf8');
    expect(script).toContain('smoke-allowlist.json');
  });

  it('lists rows, and only rows', () => {
    expect(Array.isArray(parsed.placeholder_prices)).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
  });

  it('names one live row per entry, by uuid', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const entry of rows) {
      expect(typeof entry.id).toBe('string');
      expect(String(entry.id)).toMatch(uuid);
    }
    const ids = rows.map((entry) => String(entry.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('says why each row is accepted, and when', () => {
    for (const entry of rows) {
      expect(typeof entry.reason).toBe('string');
      expect(String(entry.reason).length).toBeGreaterThan(40);
      expect(String(entry.added)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
