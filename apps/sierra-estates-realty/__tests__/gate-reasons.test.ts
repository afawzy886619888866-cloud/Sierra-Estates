/**
 * gate-reasons — the publish gate's codes, in Arabic.
 *
 * The guard that matters is the first test: every code
 * public.listings_publish_gate() can return must have a label here. A code the
 * map does not know is shown as itself (see gateReasonLabelsAr), which is
 * honest but unreadable, so the map is checked against the gate's own list
 * rather than trusted.
 */
import {
  GATE_REASON_LABELS_AR,
  gateReasonCodes,
  gateReasonLabelsAr,
} from '../lib/admin/gate-reasons';

/**
 * Every code the gate can write, read from
 * supabase/migrations/20261223_126_publish_gate_v2.sql:
 * fifteen from listings_publish_gate()'s `c` array, plus sold_marker from the
 * trigger's availability-marker branch, plus title_is_code (20261226_154) and
 * no_bedrooms (20261228_159).
 */
const CODES_THE_GATE_CAN_WRITE = [
  'no_code',
  'no_compound',
  'compound_unresolved',
  'no_size',
  'no_price',
  'placeholder_price',
  'price_scale_sale',
  'price_scale_rent',
  'no_photo',
  'no_bedrooms',
  'title_is_code',
  'no_contact',
  'placeholder_contact',
  'repeated_contact',
  'unusable_contact',
  'duplicate_live',
  'sold_marker',
];

describe('the gate reason map', () => {
  it('has an Arabic label for every code the gate can write', () => {
    for (const code of CODES_THE_GATE_CAN_WRITE) {
      const label = GATE_REASON_LABELS_AR[code];
      expect(typeof label).toBe('string');
      expect(label.trim()).not.toBe('');
      // A label identical to the code means nobody translated it.
      expect(label).not.toBe(code);
    }
  });

  it('does not carry a label for a code the gate cannot write', () => {
    // Not a rule about spelling: a code here that the gate never emits is a
    // label someone will trust and never see, and it hides a rename.
    for (const code of Object.keys(GATE_REASON_LABELS_AR)) {
      expect(CODES_THE_GATE_CAN_WRITE).toContain(code);
    }
  });
});

describe('gateReasonCodes', () => {
  it('reads the codes off the raw jsonb column', () => {
    const gate = { eligible: false, reason_codes: ['no_size', 'no_contact'] };
    expect(gateReasonCodes(gate)).toEqual(['no_size', 'no_contact']);
  });

  it('reads the codes off a camelCase record', () => {
    const gate = { eligible: false, reasonCodes: ['price_scale_sale'] };
    expect(gateReasonCodes(gate)).toEqual(['price_scale_sale']);
  });

  it('returns nothing when publish_gate is null, missing or empty', () => {
    expect(gateReasonCodes(null)).toEqual([]);
    expect(gateReasonCodes(undefined)).toEqual([]);
    expect(gateReasonCodes({})).toEqual([]);
    expect(gateReasonCodes({ reason_codes: [] })).toEqual([]);
    expect(gateReasonCodes({ reason_codes: null })).toEqual([]);
    // A released row carries no codes — the page must render nothing for it.
    expect(gateReasonCodes({ eligible: true, reason_codes: [] })).toEqual([]);
  });

  it('ignores blank entries rather than rendering an empty chip', () => {
    expect(gateReasonCodes({ reason_codes: ['no_size', '', '  ', null] })).toEqual(['no_size']);
  });
});

describe('gateReasonLabelsAr', () => {
  it('translates in the gate order, without sorting or de-duplicating', () => {
    expect(gateReasonLabelsAr(['no_size', 'no_contact'])).toEqual([
      GATE_REASON_LABELS_AR.no_size,
      GATE_REASON_LABELS_AR.no_contact,
    ]);
  });

  it('shows a code it has never seen as the code itself', () => {
    expect(gateReasonLabelsAr(['a_code_from_the_future'])).toEqual(['a_code_from_the_future']);
  });

  it('renders nothing for an empty list', () => {
    expect(gateReasonLabelsAr([])).toEqual([]);
  });
});
