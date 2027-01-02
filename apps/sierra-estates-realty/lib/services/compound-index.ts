/**
 * A PRICE INDEX COMPUTED FROM ROWS, NOT WRITTEN BY HAND (2027-01-02)
 *
 * The workbook /api/inventory/download builds carried a sheet named
 * "Compound_Price_Index" whose eight rows were typed into the route: a price per
 * square metre and a yield per compound that nothing measured, and that disagreed
 * with the hand-typed table behind the admin's heatmap (Mivida at 115,000 here
 * and 88,500 there). Public callers received that sheet too.
 *
 * This builds the index from the rows the workbook itself contains. A row counts
 * towards a price only when it carries a price above zero; towards a price per
 * square metre only when it also carries an area above zero. A compound with no
 * such row keeps its unit count and empty price cells (RULES.md: never invent a
 * number).
 */

export type ExportRow = Record<string, string | number | boolean | null | undefined>;

export type CompoundIndexRow = {
  Compound: string;
  Units: number;
  'Priced Units': number;
  'Average Price (EGP)': number | null;
  'Average Price per m² (EGP)': number | null;
  'Median Price per m² (EGP)': number | null;
};

function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  // "1,250,000 EGP" and "1250000" are both prices; "Price on Request" is not one.
  const digits = value.replace(/[^\d.]/g, '');
  if (!digits) return null;
  const parsed = Number(digits);
  return Number.isFinite(parsed) ? parsed : null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function buildCompoundIndex(rows: ExportRow[]): CompoundIndexRow[] {
  const groups = new Map<string, { units: number; priced: number; prices: number[]; perSqm: number[] }>();

  for (const row of rows) {
    const compound = String(row['Compound / Project'] ?? '').trim() || '(not stated)';
    const price = numberOf(row['Price (EGP)']);
    const area = numberOf(row['Area (m²)']);
    const group = groups.get(compound) ?? { units: 0, priced: 0, prices: [], perSqm: [] };
    group.units += 1;
    if (price !== null && price > 0) {
      group.priced += 1;
      group.prices.push(price);
      if (area !== null && area > 0) group.perSqm.push(price / area);
    }
    groups.set(compound, group);
  }

  const round = (value: number | null) => (value === null ? null : Math.round(value));

  return [...groups.entries()]
    .map(([compound, group]) => ({
      Compound: compound,
      Units: group.units,
      'Priced Units': group.priced,
      'Average Price (EGP)': round(group.prices.length ? group.prices.reduce((sum, value) => sum + value, 0) / group.prices.length : null),
      'Average Price per m² (EGP)': round(group.perSqm.length ? group.perSqm.reduce((sum, value) => sum + value, 0) / group.perSqm.length : null),
      'Median Price per m² (EGP)': round(median(group.perSqm)),
    }))
    .sort((a, b) => b.Units - a.Units || a.Compound.localeCompare(b.Compound));
}
