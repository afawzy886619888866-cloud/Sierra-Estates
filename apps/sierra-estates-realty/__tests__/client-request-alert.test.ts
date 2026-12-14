/**
 * The owner alert: the exact text he receives, and the matching rules that
 * decide which units may appear in it.
 */

jest.mock('@sierra-estates/db', () => ({
  listRecords: jest.fn().mockResolvedValue([]),
  insertRecord: jest.fn().mockResolvedValue({ id: 'mock' }),
  updateRecord: jest.fn().mockResolvedValue({ id: 'mock' }),
}));

import { buildClientRequestAlert, stripHtml } from '@/lib/server/client-request-alert';
import {
  buildHardFilter,
  relaxationStages,
  hasCleanPhoto,
  cleanCompoundText,
  resolveCompoundTarget,
} from '@/lib/server/buyer-demand-request';

const request = {
  requestCode: 'REQ-68C69DFC',
  name: 'Sherif Mansour',
  phone: '01099887766',
  mode: 'sale',
  compound: 'El Shorouk City',
  bedrooms: 4,
  budget: '15-25M',
  source: 'website_request',
};

const matches = [
  {
    unitCode: 'SHR-S-2380',
    compound: 'El Shorouk City',
    price: 25000000,
    priceFormatted: '25M EGP',
    bedrooms: 4,
    areaSqm: 650,
    mode: 'sale',
  },
  {
    unitCode: 'SHR-V-19',
    compound: 'El Shorouk City',
    price: 22000000,
    priceFormatted: '22M EGP',
    bedrooms: 4,
    areaSqm: 400,
    mode: 'sale',
  },
];

describe('owner alert text', () => {
  it('carries the request code, the client, the ask and the unit codes with prices', () => {
    const text = buildClientRequestAlert(request, matches);

    expect(text).toContain('REQ-68C69DFC');
    expect(text).toContain('Sherif Mansour');
    expect(text).toContain('01099887766');
    expect(text).toContain('بيع');
    expect(text).toContain('El Shorouk City');
    expect(text).toContain('15-25M');
    expect(text).toContain('SHR-S-2380');
    expect(text).toContain('25M EGP');
    expect(text).toContain('SHR-V-19');
    expect(text).toContain('admin/client-requests');
  });

  it('says so plainly when nothing matches, instead of sending an empty list', () => {
    const text = buildClientRequestAlert(request, []);
    expect(text).toContain('مفيش وحدات مطابقة');
  });

  it('escapes client input before it reaches Telegram HTML', () => {
    const text = buildClientRequestAlert({ ...request, name: '<b>bold</b>' }, matches);
    expect(text).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(text).not.toContain('<b>bold</b>');
  });

  it('strips the HTML for a plain-text channel', () => {
    const plain = stripHtml(buildClientRequestAlert(request, matches));
    expect(plain).not.toMatch(/<[^>]+>/);
    expect(plain).toContain('SHR-S-2380');
  });
});

describe('hard filters that gate the message', () => {
  const filter = buildHardFilter({
    mode: 'sale',
    compounds: ['El Shorouk City'],
    budgetMax: 25000000,
  });

  it('rejects the wrong deal type even when its score would be high', () => {
    const rental = {
      code: 'OSA540-D2',
      compound: 'El Shorouk City',
      mode: 'rent',
      price: 95000,
    };
    expect(filter(rental)).toEqual({ ok: false, reason: 'mode:rent' });
  });

  it('rejects another compound', () => {
    const eastown = { code: 'X', compound: 'Eastown', mode: 'sale', price: 20000000 };
    expect(filter(eastown)).toEqual({ ok: false, reason: 'other_compound' });
  });

  it('rejects a unit above the budget ceiling', () => {
    const dear = { code: 'Y', compound: 'El Shorouk City', mode: 'sale', price: 40000000 };
    expect(filter(dear)).toEqual({ ok: false, reason: 'over_budget' });
  });

  it('rejects a unit with no price', () => {
    const noPrice = { code: 'Z', compound: 'El Shorouk City', mode: 'sale', price: 0 };
    expect(filter(noPrice)).toEqual({ ok: false, reason: 'no_price' });
  });

  it('accepts the unit that actually fits', () => {
    const good = { code: 'SHR-S-2380', compound: '‎El Shorouk City', mode: 'sale', price: 25000000 };
    expect(filter(good)).toEqual({ ok: true });
  });
});

describe('clean photo gate', () => {
  it('accepts a real hosted image', () => {
    expect(
      hasCleanPhoto({
        images: ['https://static.shared.propertyfinder.eg/media/images/listing/abc/original.jpg'],
      }),
    ).toBe(true);
  });

  it('rejects a placeholder, a broken string and an empty gallery', () => {
    expect(hasCleanPhoto({ image: 'https://cdn.example.com/placeholder.jpg' })).toBe(false);
    expect(hasCleanPhoto({ images: 'not-a-url' })).toBe(false);
    expect(hasCleanPhoto({})).toBe(false);
  });
});

describe('compound resolution through the registry', () => {
  const filter = buildHardFilter({
    mode: 'sale',
    compounds: ['El Shorouk City'],
    budgetMax: 25000000,
  });

  it('resolves the picker name to its zone, with the invisible LRM stripped', () => {
    const resolved = resolveCompoundTarget('\u200eEl Shorouk City');
    expect(resolved?.name).toBe('el shorouk city');
    expect(resolved?.zone).toBe('shorouk');
    expect(cleanCompoundText('\u200eEl Shorouk City ')).toBe('el shorouk city');
  });

  it('accepts a unit whose compound is the canonical name', () => {
    expect(filter({ compound: '\u200eEl Shorouk City', mode: 'sale', price: 20000000 })).toEqual({
      ok: true,
    });
  });

  it('accepts a Shorouk unit whose compound field is junk but whose city is Shorouk', () => {
    expect(
      filter({
        compound: 'For delicate Cliental only !!!! Unimaginable $$$',
        city: 'Shorouk',
        mode: 'sale',
        price: 20000000,
      }),
    ).toEqual({ ok: true });
  });

  it('still rejects a known compound in another zone', () => {
    expect(filter({ compound: 'Mivida', city: 'New Cairo', mode: 'sale', price: 20000000 })).toEqual({
      ok: false,
      reason: 'other_compound',
    });
  });
});

describe('price sanity band (derived from the live inventory)', () => {
  const base = {
    name: 'TEST - Instinct QA',
    phone: '+201000000000',
    mode: 'sale' as const,
    budgetMax: 25_000_000,
  };

  it('rejects a sale priced like a monthly rent', () => {
    const filter = buildHardFilter(base);
    const verdict = filter({ price: 100_000, deal_type: 'sale', compound: 'Eastown' });
    expect(verdict).toEqual({ ok: false, reason: 'price_rent_shaped' });
  });

  it('rejects a rent priced like a sale', () => {
    const filter = buildHardFilter({ ...base, mode: 'rent', budgetMax: undefined });
    const verdict = filter({ price: 1_700_000_000, deal_type: 'rent', compound: 'New Cairo' });
    expect(verdict).toEqual({ ok: false, reason: 'price_sale_shaped' });
  });

  it('accepts a sale above the floor and a rent below the ceiling', () => {
    expect(
      buildHardFilter(base)({ price: 8_500_000, deal_type: 'sale', compound: 'New Cairo' }).ok,
    ).toBe(true);
    expect(
      buildHardFilter({ ...base, mode: 'rent' })({ price: 60_000, deal_type: 'rent', compound: 'New Cairo' })
        .ok,
    ).toBe(true);
  });
});

describe('relaxation ladder', () => {
  const base = {
    name: 'TEST - Instinct QA',
    phone: '+201000000000',
    mode: 'sale' as const,
    bedrooms: 4,
    budgetMax: 10_000_000,
    compounds: ['El Shorouk City'],
  };

  it('relaxes in the fixed order: bedrooms -1, then budget +25%, then same zone', () => {
    const stages = relaxationStages(base);
    expect(stages.map((stage) => stage.label.split(' ')[0])).toEqual(['bedrooms', 'budget', 'same']);
    expect(stages[0].input.bedrooms).toBe(3);
    expect(stages[1].input.budgetMax).toBe(12_500_000);
    expect(stages[1].input.bedrooms).toBe(3); // stages accumulate
    expect(stages[2].input.compounds).toEqual([]);
    expect(stages[2].input.zone).toBeTruthy();
  });

  it('never relaxes bedrooms below one, and stops after three stages', () => {
    const stages = relaxationStages({ ...base, bedrooms: 1 });
    expect(stages.length).toBeLessThanOrEqual(3);
    expect(stages.every((stage) => (stage.input.bedrooms ?? 1) >= 1)).toBe(true);
  });

  it('has no stages when there is nothing to relax', () => {
    expect(relaxationStages({ name: 'x', phone: '1' })).toEqual([]);
  });
});

describe('bedrooms filter', () => {
  const base = { name: 'x', phone: '1', mode: 'sale' as const, bedrooms: 5, budgetMax: 30_000_000 };

  it('rejects a unit with fewer bedrooms than asked', () => {
    expect(buildHardFilter(base)({ price: 9_000_000, mode: 'sale', bedrooms: 3 })).toEqual({
      ok: false,
      reason: 'fewer_bedrooms',
    });
  });

  it('accepts it once the ladder has relaxed bedrooms by one', () => {
    expect(buildHardFilter({ ...base, bedrooms: 2 })({ price: 9_000_000, mode: 'sale', bedrooms: 3 }).ok).toBe(true);
  });
});

describe('a row that does not state its mode', () => {
  it('is judged by the requested mode, not silently by the rent branch', () => {
    const filter = buildHardFilter({ name: 'x', phone: '1', mode: 'sale', budgetMax: 30_000_000 });
    // No mode/deal_type/purpose on the row: the empty-string fallback used to
    // take the rent branch and let a 60,000 EGP "sale" through.
    expect(filter({ price: 60_000 })).toEqual({ ok: false, reason: 'price_rent_shaped' });
    expect(filter({ price: 9_000_000 }).ok).toBe(true);
  });
});

describe('units that do not state their bedrooms', () => {
  it('are labelled, not excluded, and can never make a request exact', async () => {
    const { computeCandidateScore } = await import('@/lib/server/buyer-demand-request');
    const scored = computeCandidateScore(
      { unitCode: 'HB-S-2063', price: 8_500_000, mode: 'sale', compound: 'Hyde Park', images: ['https://cdn.example.com/a-real-photo-123456.jpg'] },
      { name: 'x', phone: '1', mode: 'sale', bedrooms: 5, budgetMax: 30_000_000 },
    );
    expect(scored?.match.bedroomsUnconfirmed).toBe(true);
    expect(scored?.match.reasons).toContain('Bedrooms unconfirmed');
  });
});
