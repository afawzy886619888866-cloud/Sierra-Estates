/**
 * lib/server/intent-parser — the Arabic/English NL → structured-filter parser
 * behind "Ask Inventory AI".
 *
 * Contract under test:
 *  - Arabic/English/franco queries parse into the same canonical vocabulary
 *    (gazetteer compounds, unit types, deal types).
 *  - Budget phrases: ranges («من 2 لـ 3 مليون»), caps («بحد اقصى 4M»),
 *    plain millions («3 مليون»).
 *  - §21 no-fabrication: an unstated dimension stays null.
 *  - toFiltersJson emits EXACTLY the snake_case p_filters keys the
 *    match_properties_hybrid RPC (migration 061) reads.
 */
import {
  parseQueryIntent,
  toFiltersJson,
  toWesternDigits,
} from '../lib/server/intent-parser';

describe('toWesternDigits', () => {
  it('converts Arabic-Indic and Persian digits', () => {
    expect(toWesternDigits('٣٥')).toBe('35');
    expect(toWesternDigits('۱۲')).toBe('12');
  });
});

describe('parseQueryIntent — Arabic', () => {
  it('extracts compound, unit type, budget, area and bedrooms', () => {
    const intent = parseQueryIntent('شقة 3 غرف 150م في ميفيدا ميزانية 3 مليون');
    expect(intent.compounds).toContain('Mivida');
    expect(intent.unitTypes).toContain('apartment');
    expect(intent.bedroomsMin).toBe(3);
    expect(intent.areaMin).toBe(150);
    expect(intent.areaMax).toBe(150);
    expect(intent.budgetMax).toBe(3_000_000);
    expect(intent.dealType).toBeNull(); // unstated — never invented
  });

  it('extracts deal type from verbs (ايجار/تمليك)', () => {
    expect(parseQueryIntent('شقة للايجار في التجمع الخامس').dealType).toBe('rent');
    expect(parseQueryIntent('فيلا للبيع في هايد بارك').dealType).toBe('sale');
  });

  it('handles Arabic-Indic digits end to end', () => {
    const intent = parseQueryIntent('شقة ٣ غرف ١٥٠م في ميفيدا ٣ مليون');
    expect(intent.bedroomsMin).toBe(3);
    expect(intent.areaMin).toBe(150);
    expect(intent.budgetMax).toBe(3_000_000);
  });

  it('parses budget ranges', () => {
    const intent = parseQueryIntent('شقة من 2 لـ 3 مليون في ميفيدا');
    expect(intent.budgetMin).toBe(2_000_000);
    expect(intent.budgetMax).toBe(3_000_000);
  });
});

describe('parseQueryIntent — English/franco', () => {
  it('parses an English query', () => {
    const intent = parseQueryIntent('2 bed apartment mivida for rent up to 4M');
    expect(intent.compounds).toContain('Mivida');
    expect(intent.unitTypes).toContain('apartment');
    expect(intent.bedroomsMin).toBe(2);
    expect(intent.dealType).toBe('rent');
    expect(intent.budgetMax).toBe(4_000_000);
  });

  it('parses area ranges', () => {
    const intent = parseQueryIntent('apartment from 120 to 180 sqm in Hyde Park');
    expect(intent.areaMin).toBe(120);
    expect(intent.areaMax).toBe(180);
    expect(intent.compounds).toContain('Hyde Park');
  });
});

describe('parseQueryIntent — §21 no-fabrication', () => {
  it('keeps unstated dimensions null', () => {
    const intent = parseQueryIntent('اي حاجة متاحة');
    expect(intent.budgetMin).toBeNull();
    expect(intent.budgetMax).toBeNull();
    expect(intent.areaMin).toBeNull();
    expect(intent.bedroomsMin).toBeNull();
    expect(intent.unitTypes).toEqual([]);
    expect(intent.dealType).toBeNull();
  });
});

describe('toFiltersJson — RPC key parity (migration 061)', () => {
  it('emits exactly the snake_case keys the RPC reads', () => {
    const filters = toFiltersJson(
      parseQueryIntent('شقة 150م في ميفيدا للبيع ميزانية 3 مليون'),
    );
    expect(Object.keys(filters).sort()).toEqual(
      ['area_max', 'area_min', 'budget_max', 'compounds', 'deal_type', 'exclude_dubai', 'unit_types'].sort(),
    );
    expect(filters.budget_max).toBe(3_000_000);
    expect(filters.area_min).toBe(150);
    expect(filters.compounds).toEqual(['Mivida']);
    expect(filters.unit_types).toEqual(['apartment']);
    expect(filters.deal_type).toBe('sale');
    expect(filters.exclude_dubai).toBe(true);
  });

  it('omits absent keys entirely (never nulls)', () => {
    const filters = toFiltersJson(parseQueryIntent('units'));
    expect(filters).toEqual({ exclude_dubai: true });
    expect('budget_min' in filters).toBe(false);
    expect('area_min' in filters).toBe(false);
  });
});
