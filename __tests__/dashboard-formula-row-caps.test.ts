/**
 * Tests: the Dashboard-tab formula repair.
 *
 * THE DEFECT THESE COVER
 *   Every counter on the master workbook's Dashboard tab stops at a literal row
 *   (`Master_Inventory!A2:A1000`), so the tab counts the first 999 units and
 *   prints that as the total. The repair widens each bounded range to an
 *   open-ended one (`A2:A`).
 *
 *   A range that is widened must stay widened, and a formula with no bounded
 *   range must come back byte-identical — the script runs against a live tab.
 */
import { describe, it, expect } from 'vitest';
import { widenRowBounds, planDashboardRepair } from '../scripts/inventory/repair-dashboard-formulas.mjs';

describe('widenRowBounds', () => {
  it('opens a single bounded range', () => {
    expect(widenRowBounds('=COUNTA(Master_Inventory!A2:A1000)')).toBe(
      '=COUNTA(Master_Inventory!A2:A)'
    );
  });

  it('opens both ranges of a COUNTIFS', () => {
    expect(
      widenRowBounds('=COUNTIFS(Master_Inventory!O2:O1000,"Available",Master_Inventory!C2:C1000,"Rent")')
    ).toBe('=COUNTIFS(Master_Inventory!O2:O,"Available",Master_Inventory!C2:C,"Rent")');
  });

  it('opens a range that stopped at a different row than the rest', () => {
    // The tab mixes 1000 and 6000 — both are the same defect.
    expect(
      widenRowBounds(
        '=SUMPRODUCT((Master_Inventory!S2:S6000<>"")*(Master_Inventory!S2:S6000<TEXT(TODAY()-30,"YYYY-MM-DD")))'
      )
    ).toBe(
      '=SUMPRODUCT((Master_Inventory!S2:S<>"")*(Master_Inventory!S2:S<TEXT(TODAY()-30,"YYYY-MM-DD")))'
    );
  });

  it('opens the range a QUERY reads', () => {
    expect(
      widenRowBounds(
        '=QUERY(Master_Inventory!A2:O1000, "SELECT D, count(A) WHERE O = \'Available\' GROUP BY D LIMIT 10")'
      )
    ).toBe(
      '=QUERY(Master_Inventory!A2:O, "SELECT D, count(A) WHERE O = \'Available\' GROUP BY D LIMIT 10")'
    );
  });

  it('opens a range on a review tab', () => {
    expect(widenRowBounds('=COUNTA(Conflicts!A2:A1000)')).toBe('=COUNTA(Conflicts!A2:A)');
    expect(widenRowBounds('=COUNTIF(Client_Requests!E2:E1000,"Rent")')).toBe(
      '=COUNTIF(Client_Requests!E2:E,"Rent")'
    );
  });

  it('keeps an absolute reference absolute', () => {
    expect(widenRowBounds("=COUNTA('Master_Inventory'!$A$2:$A$1000)")).toBe(
      "=COUNTA('Master_Inventory'!$A$2:$A)"
    );
  });

  it('leaves a formula with no bounded range alone', () => {
    const untouched = '=TEXT(NOW(),"YYYY-MM-DD HH:MM")';
    expect(widenRowBounds(untouched)).toBe(untouched);
  });

  it('is idempotent', () => {
    const once = widenRowBounds('=COUNTIF(Master_Inventory!B2:B1000,"Broker")');
    expect(widenRowBounds(once)).toBe(once);
  });

  it('passes non-formula cell values through', () => {
    expect(widenRowBounds('TOTAL UNITS')).toBe('TOTAL UNITS');
    expect(widenRowBounds('')).toBe('');
  });
});

describe('planDashboardRepair', () => {
  it('reports only the cells that change, by A1 address', () => {
    const tab = [
      ['SIERRA ESTATES - INVENTORY DASHBOARD'],
      ['Auto-updates from Master_Inventory. Last recalc:', '=TEXT(NOW(),"YYYY-MM-DD HH:MM")'],
      [],
      ['TOTAL UNITS', '=COUNTA(Master_Inventory!A2:A1000)'],
      ['  Broker', '=COUNTIF(Master_Inventory!B2:B1000,"Broker")'],
      ['  Already fixed', '=COUNTIF(Master_Inventory!B2:B,"Broker")'],
    ];

    const plan = planDashboardRepair(tab);

    expect(plan).toEqual([
      { a1: 'B4', before: '=COUNTA(Master_Inventory!A2:A1000)', after: '=COUNTA(Master_Inventory!A2:A)' },
      {
        a1: 'B5',
        before: '=COUNTIF(Master_Inventory!B2:B1000,"Broker")',
        after: '=COUNTIF(Master_Inventory!B2:B,"Broker")',
      },
    ]);
  });

  it('finds nothing to do on an already-repaired tab', () => {
    const plan = planDashboardRepair([
      ['TOTAL UNITS', '=COUNTA(Master_Inventory!A2:A)'],
      ['  Broker', '=COUNTIF(Master_Inventory!B2:B,"Broker")'],
    ]);

    expect(plan).toEqual([]);
  });
});
