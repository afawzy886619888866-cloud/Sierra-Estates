/**
 * THE WORKBOOK'S PRICE INDEX IS COMPUTED FROM ITS OWN ROWS (2027-01-02)
 * ──────────────────────────────────────────────────────────────────────────
 * /api/inventory/download carried a sheet named "Compound_Price_Index" with
 * eight rows typed into the route: prices per square metre and yields that
 * nothing measured, disagreeing with the hand-typed table behind the admin's
 * heatmap, and handed to public callers with the rest of the workbook.
 *
 * The sheet is now built from the rows the workbook contains. These cases pin
 * what counts towards a figure and what leaves a cell empty.
 */
import { buildCompoundIndex } from '@/lib/services/compound-index';

const row = (compound: string, price?: number | string, area?: number | string) => ({
  'Compound / Project': compound,
  'Price (EGP)': price,
  'Area (m²)': area,
});

describe('buildCompoundIndex', () => {
  it('counts every row of a compound, and prices only the rows that carry one', () => {
    const [mivida] = buildCompoundIndex([
      row('Mivida', 2_000_000, 200),
      row('Mivida', 0, 180),
      row('Mivida', 'Price on Request', 150),
      row('Mivida', 3_000_000, 300),
    ]);

    expect(mivida.Units).toBe(4);
    expect(mivida['Priced Units']).toBe(2);
    expect(mivida['Average Price (EGP)']).toBe(2_500_000);
  });

  it('gives the average and the median price per square metre from price and area', () => {
    const [park] = buildCompoundIndex([
      row('Hyde Park', 1_000_000, 100),
      row('Hyde Park', 3_000_000, 200),
      row('Hyde Park', 12_000_000, 300),
    ]);

    // per m²: 10,000, 15,000 and 40,000
    expect(park['Average Price per m² (EGP)']).toBe(21_667);
    expect(park['Median Price per m² (EGP)']).toBe(15_000);
  });

  it('leaves the price cells empty for a compound whose rows carry no price, and keeps its count', () => {
    const [unknown] = buildCompoundIndex([row('Eastown', 0, 120), row('Eastown')]);

    expect(unknown.Units).toBe(2);
    expect(unknown['Priced Units']).toBe(0);
    expect(unknown['Average Price (EGP)']).toBeNull();
    expect(unknown['Average Price per m² (EGP)']).toBeNull();
    expect(unknown['Median Price per m² (EGP)']).toBeNull();
  });

  it('does not divide by an area of zero', () => {
    const [zero] = buildCompoundIndex([row('Madinaty', 1_500_000, 0)]);

    expect(zero['Priced Units']).toBe(1);
    expect(zero['Average Price per m² (EGP)']).toBeNull();
  });

  it('reads a price written with separators, and groups a blank compound as not stated', () => {
    const index = buildCompoundIndex([row('', '1,250,000 EGP', 100), row('   ', 750_000, 100)]);

    expect(index).toHaveLength(1);
    expect(index[0].Compound).toBe('(not stated)');
    expect(index[0]['Average Price (EGP)']).toBe(1_000_000);
  });

  it('answers an empty index for no rows, and orders by unit count', () => {
    expect(buildCompoundIndex([])).toEqual([]);

    const index = buildCompoundIndex([row('Small', 1, 1), row('Large', 1, 1), row('Large', 1, 1)]);
    expect(index.map((entry) => entry.Compound)).toEqual(['Large', 'Small']);
  });
});
