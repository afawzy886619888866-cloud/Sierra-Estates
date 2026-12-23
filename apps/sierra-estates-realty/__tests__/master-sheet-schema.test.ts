/** @jest-environment node */
/**
 * The master-sheet column contract, as the canonical sync reads it.
 *
 * 2026-12-23: the in-process reader (lib/services/master-sheet-sync.ts) is
 * gone, and with it the tests that drove it. What remains here is the part both
 * writers always shared: the exact-name header resolution that decides whether a
 * row is written at all, kept because a silent positional fallback would map
 * Phone onto Price.
 */
import { MASTER_HEADERS, MASTER_RANGE, MASTER_TAB_GID_DEFAULT, resolveMasterColumns, cellText, MasterSchemaError } from '@/lib/services/master-sheet-schema';

const HEADERS = [...MASTER_HEADERS] as string[];


describe('resolveMasterColumns', () => {
  it('maps today\'s live 25-column schema by exact name', () => {
    expect(HEADERS).toHaveLength(25);
    const { cols, missingOptional, extra } = resolveMasterColumns(HEADERS);
    expect(cols['Phone']).toBe(12);
    expect(cols['Price (EGP)']).toBe(4);
    expect(cols['Phone']).not.toBe(cols['Price (EGP)']);
    expect(missingOptional).toEqual([]);
    expect(extra).toEqual([]);
  });

  it('tolerates case, spacing and nbsp differences', () => {
    const h = HEADERS.map((x) => (x === 'Unit Code' ? '  unit\u00a0 CODE ' : x));
    expect(resolveMasterColumns(h).cols['Unit Code']).toBe(0);
  });

  it('fails closed when a required header is missing (no positional fallback)', () => {
    const h = HEADERS.map((x) => (x === 'Phone' ? 'Mobile' : x));
    expect(() => resolveMasterColumns(h)).toThrow(MasterSchemaError);
    expect(() => resolveMasterColumns(h)).toThrow(/missing required header "Phone"/);
  });

  it('fails closed on an ambiguous (duplicated) required header', () => {
    const h = [...HEADERS, 'Phone'];
    expect(() => resolveMasterColumns(h)).toThrow(/ambiguous header "Phone"/);
  });

  it('only warns for missing optional headers and reports extras', () => {
    const h = HEADERS.filter((x) => x !== 'Floor').concat('Brand New Col');
    const r = resolveMasterColumns(h);
    expect(r.missingOptional).toContain('Floor');
    expect(r.extra).toContain('Brand New Col');
  });
});

describe('cellText', () => {
  it('handles numbers, null and whitespace', () => {
    expect(cellText(5000000)).toBe('5000000');
    expect(cellText(null)).toBe('');
    expect(cellText(undefined)).toBe('');
    expect(cellText('  x ')).toBe('x');
    expect(cellText(NaN)).toBe('');
  });
});
