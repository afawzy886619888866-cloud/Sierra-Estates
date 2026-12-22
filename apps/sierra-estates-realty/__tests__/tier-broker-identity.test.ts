/**
 * Tests: the broker tier writes a pool row back under its own code.
 *
 * Why (2026-12-22). The broker pool is `listings` itself. The tier handed each
 * unit the pool row's `id` as its identity, and `unitToRow` turns that identity
 * into the new row's `code`. So a run inserted a row whose code was the id of
 * the row it was built from; the next run picked that row up and chained off
 * it. In one day, 84 of the 141 rows added carried a `code` that was another
 * row's `id`, all of them `whatsapp_broker`, and the worst advert was held
 * eight times under eight codes.
 *
 * The identity of a pool row is its `code`. A row without one returns
 * undefined, which is what makes `unitToRow` fall through to `syntheticCode`.
 */
import { brokerIdentity } from '../lib/inventory/tier-pipeline';

it('identifies a pool row by its own code, not by its id', () => {
  const row = { id: 'a82a43c5-32cb-4d50-8c5c-a17a7685a58d', code: 'SE-BRK-0ABC123' };

  expect(brokerIdentity(row)).toBe('SE-BRK-0ABC123');
  expect(brokerIdentity(row)).not.toBe(row.id);
});

it('gives the same identity on every run, so the second write is a collision and not a new row', () => {
  const row = { id: 'a82a43c5-32cb-4d50-8c5c-a17a7685a58d', code: 'SE-BRK-0ABC123' };

  expect(brokerIdentity(row)).toBe(brokerIdentity(row));
});

it('returns undefined for a row with no code, so the pipeline mints the deterministic synthetic code', () => {
  expect(brokerIdentity({ id: 'a82a43c5', code: null })).toBeUndefined();
  expect(brokerIdentity({ id: 'a82a43c5' })).toBeUndefined();
  expect(brokerIdentity({ id: 'a82a43c5', code: '   ' })).toBeUndefined();
});

it('does not fall back to the id when the code is missing', () => {
  const row = { id: 'a82a43c5-32cb-4d50-8c5c-a17a7685a58d', code: null };

  expect(brokerIdentity(row)).not.toBe(row.id);
});
