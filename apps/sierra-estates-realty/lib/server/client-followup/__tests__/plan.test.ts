import { createHash } from 'node:crypto';
import { normalizePhoneCanonical } from '@/lib/whatsapp/opt-out';
import {
  FOLLOWUP_RULES,
  buildBody,
  fingerprint,
  isTestClient,
  paceSlots,
  planBatch,
  priceText,
  readRequirement,
  canonicalPhone,
  sha256Hex,
  unitEligibility,
  weekKey,
  type ClientRequirement,
  type PublishedUnit,
} from '../plan';

/**
 * The follow-up's rules, tested where they can be broken quietly: a price that
 * becomes zero, a second message in the same week, a unit that was never
 * published, a batch that fires all at once.
 */

const unit = (over: Partial<PublishedUnit> = {}): PublishedUnit => ({
  code: 'SE-SL-NEW-1',
  compound: 'Mountain View iCity',
  propertyType: 'Villa',
  dealType: 'rent',
  areaSqm: 287,
  bedrooms: 4,
  price: 65000,
  photoCount: 14,
  photo: 'https://cdn.example/1.jpg',
  status: 'active',
  publishStatus: 'PUBLISHABLE',
  ...over,
});

const client = (over: Partial<ClientRequirement> = {}): ClientRequirement => ({
  ref: 'lead:1',
  name: 'Ivy Baker',
  phone: '201234567890',
  language: 'en',
  dealType: 'rent',
  compound: 'Mountain View iCity',
  propertyType: 'Villa',
  areaSqm: 287,
  bedrooms: 4,
  budgetMin: null,
  budgetMax: 70000,
  hasRequirement: true,
  consented: true,
  source: 'property-finder',
  createdAt: '2026-12-10T00:00:00.000Z',
  ...over,
});

const NOW = new Date('2026-12-20T09:00:00Z');
const fixedRandom = () => 0.5;

describe('the fingerprint', () => {
  it('is sha256 of the payload, and agrees with node crypto', () => {
    expect(sha256Hex('hello world')).toBe(createHash('sha256').update('hello world').digest('hex'));
  });

  it('changes when a single character of the body changes', () => {
    const a = fingerprint({ phone: '201234567890', body: 'نص', unitCode: 'U1' });
    const b = fingerprint({ phone: '201234567890', body: 'نص ', unitCode: 'U1' });
    expect(a).toHaveLength(64);
    expect(a).not.toBe(b);
  });
});

describe('the phone number', () => {
  it("agrees with the app's own canonical phone, so a client cannot slip past the weekly rule", () => {
    const samples = ['+20 100 000 0111', '01000000111', '00201000000111', '201000000111', '447700900123', '٠١٠٠٠٠٠٠١١١'];
    for (const sample of samples) {
      expect(canonicalPhone(sample)).toBe(normalizePhoneCanonical(sample));
    }
  });
});

describe('the week key', () => {
  it('reads the Cairo week, not the UTC one', () => {
    // 22:30 UTC on Sunday 20 Dec is already Monday 00:30 in Cairo.
    expect(weekKey(new Date('2026-12-20T22:30:00Z'))).toBe('2026-W52');
    expect(weekKey(new Date('2026-12-20T09:00:00Z'))).toBe('2026-W51');
  });
});

describe('the price', () => {
  it('prints the real price and never a zero', () => {
    expect(priceText(6500000, 'ar')).toBe('6,500,000 جنيه');
    expect(priceText(6500000, 'en')).toBe('EGP 6,500,000');
    expect(priceText(0, 'ar')).toBe('السعر عند الطلب');
    expect(priceText(null, 'en')).toBe('Price on request');
  });

  it('refuses the placeholder prices the public site already hides', () => {
    for (const price of FOLLOWUP_RULES.placeholderPrices) {
      expect(priceText(price, 'ar')).toBe('السعر عند الطلب');
    }
  });
});

describe('which units may be offered', () => {
  it('accepts a published, photographed, priced unit', () => {
    expect(unitEligibility(unit()).ok).toBe(true);
  });

  it('refuses an unpublished one', () => {
    expect(unitEligibility(unit({ publishStatus: 'REVIEW_REQUIRED' })).ok).toBe(false);
  });

  it('refuses one with no price, and one with only a placeholder price', () => {
    expect(unitEligibility(unit({ price: 0 })).reasons).toContain('no_price');
    expect(unitEligibility(unit({ price: 999 })).reasons).toContain('placeholder_price');
  });

  it('refuses one with no photo', () => {
    expect(unitEligibility(unit({ photoCount: 0, photo: null })).ok).toBe(false);
  });
});

describe('reading the requirement the client actually stated', () => {
  it('parses the markers the /request form writes into notes', () => {
    const requirement = readRequirement({
      notes: '[Intent: Sale] | [Beds: 3] | [Budget: 6–10M] | [Preferred: Greater New Cairo]',
    });
    expect(requirement.dealType).toBe('sale');
    expect(requirement.bedrooms).toBe(3);
    expect(requirement.budgetMin).toBe(6_000_000);
    expect(requirement.budgetMax).toBe(10_000_000);
    expect(requirement.compound).toBe('Greater New Cairo');
    expect(requirement.hasRequirement).toBe(true);
  });

  it('leaves an unstated budget null rather than zero', () => {
    const requirement = readRequirement({ notes: '[Intent: Rent]' });
    expect(requirement.budgetMin).toBeNull();
    expect(requirement.budgetMax).toBeNull();
  });
});

describe('who is skipped', () => {
  it('skips test rows and placeholder numbers', () => {
    expect(isTestClient({ name: 'TEST - DO NOT CONTACT', phone: '201000000000' })).toBe(true);
    expect(isTestClient({ name: '.', phone: '201012038261' })).toBe(true);
    expect(isTestClient({ name: 'Maria Lopez', phone: '34600111222' })).toBe(false);
  });
});

describe('the batch', () => {
  it('sends one client the unit they asked for, in their language', () => {
    const result = planBatch({
      clients: [client()],
      units: [unit()],
      contactedThisWeek: [],
      optedOut: [],
      now: NOW,
      random: fixedRandom,
    });
    expect(result.counts.planned).toBe(1);
    const [message] = result.batch;
    expect(message.unitCode).toBe('SE-SL-NEW-1');
    expect(message.language).toBe('en');
    expect(message.body).toContain('https://sierra-estates.net/property/SE-SL-NEW-1');
    expect(message.body).toContain('/request');
    expect(message.body).toContain('25%');
    expect(message.body).toContain('24 hours');
  });

  it('writes Arabic for an Egyptian number', () => {
    const result = planBatch({
      clients: [client({ phone: '201111776668', language: 'ar', name: 'أحمد', compound: null })],
      units: [unit({ compound: null })],
      contactedThisWeek: [],
      optedOut: [],
      now: NOW,
      random: fixedRandom,
    });
    expect(result.batch[0].language).toBe('ar');
    expect(result.batch[0].body).toContain('خصم ٢٥٪');
    expect(result.batch[0].body).toContain('٢٤ ساعة');
  });

  it('never plans a client who was already contacted this week', () => {
    const result = planBatch({
      clients: [client()],
      units: [unit()],
      contactedThisWeek: ['201234567890'],
      optedOut: [],
      now: NOW,
      random: fixedRandom,
    });
    expect(result.batch).toHaveLength(0);
    expect(result.counts.skipped_already_this_week).toBe(1);
  });

  it('never plans an opted-out client or one without consent', () => {
    const result = planBatch({
      clients: [client(), client({ ref: 'lead:2', phone: '201234567891', consented: false })],
      units: [unit()],
      contactedThisWeek: [],
      optedOut: ['201234567890'],
      now: NOW,
      random: fixedRandom,
    });
    expect(result.batch).toHaveLength(0);
    expect(result.counts.skipped_opted_out).toBe(1);
    expect(result.counts.skipped_no_consent).toBe(1);
  });

  it('holds back a client whose compound has no published unit', () => {
    const result = planBatch({
      clients: [client({ compound: 'Some Other Compound' })],
      units: [unit()],
      contactedThisWeek: [],
      optedOut: [],
      now: NOW,
      random: fixedRandom,
    });
    expect(result.batch).toHaveLength(0);
    expect(result.counts.skipped_no_unit).toBe(1);
  });

  it('sends the invitation, and no unit, when the client named no requirement', () => {
    const result = planBatch({
      clients: [client({ compound: null, propertyType: null, areaSqm: null, bedrooms: null, budgetMax: null, dealType: null, hasRequirement: false })],
      units: [unit()],
      contactedThisWeek: [],
      optedOut: [],
      now: NOW,
      random: fixedRandom,
    });
    expect(result.batch).toHaveLength(1);
    expect(result.batch[0].unitCode).toBeNull();
    expect(result.batch[0].unitPriceText).toBe('');
    expect(result.batch[0].body).toContain('/request');
    expect(result.counts.without_requirement).toBe(1);
  });

  it('offers the unit the platform itself already matched, before its own scoring', () => {
    const result = planBatch({
      clients: [client({ preferredUnitCodes: ['SE-SL-NEW-9'] })],
      units: [unit(), unit({ code: 'SE-SL-NEW-9', compound: 'Something Else', propertyType: null, bedrooms: 1, areaSqm: 60, price: 40000 })],
      contactedThisWeek: [],
      optedOut: [],
      now: NOW,
      random: fixedRandom,
    });
    expect(result.batch[0].unitCode).toBe('SE-SL-NEW-9');
    expect(result.batch[0].matchReasons).toContain('site_match');
  });

  it('caps the batch and says how many were left for the next run', () => {
    const clients = Array.from({ length: 14 }, (_, index) =>
      client({ ref: `lead:${index}`, phone: `2012345678${String(10 + index).slice(-2)}` }),
    );
    const result = planBatch({
      clients,
      units: [unit()],
      contactedThisWeek: [],
      optedOut: [],
      now: NOW,
      random: fixedRandom,
    });
    expect(result.batch).toHaveLength(FOLLOWUP_RULES.batchSize);
    expect(result.counts.skipped_batch_full).toBe(14 - FOLLOWUP_RULES.batchSize);
  });

  it('spaces the messages out instead of firing them together', () => {
    const slots = paceSlots(NOW, 5, { random: () => 0.999 });
    const gaps = slots.slice(1).map((slot, index) => (Date.parse(slot) - Date.parse(slots[index])) / 60_000);
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(FOLLOWUP_RULES.gapMinutesMin);
      expect(gap).toBeLessThanOrEqual(FOLLOWUP_RULES.gapMinutesMax);
    }
  });
});

describe('the body', () => {
  it('carries the price text it was given, never a computed one', () => {
    const { body } = buildBody({ language: 'en', name: 'Sam', unit: unit({ price: 0 }) });
    expect(body).toContain('Price on request');
    expect(body).not.toContain('EGP 0');
  });
});
