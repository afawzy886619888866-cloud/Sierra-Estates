/**
 * The public payload rule (2026-12-31).
 *
 * /api/inventory answered 200 with no auth and carried, per unit, the staff
 * member's name, the sheet's raw location string, the staff moderation switch
 * and the exact coordinate. The owner's rule is that owner data never leaves
 * the building; these tests are the fence around it.
 */
import { toPublicRecord, toPublicUnit } from '../lib/inventory/public-payload';
import { publicPin, PUBLIC_PIN_STEP_DEG } from '../lib/inventory/public-geo';

describe('the public payload', () => {
  const unit = {
    id: 'u1',
    code: 'MAD-S-2131',
    aiFairPrice: 5_700_000,
    agent: 'Karim Mansour',
    rawLocation: 'Madinaty - Banafseg 2 - villa 402',
    publishToClient: true,
    segment: 'broker_buy',
    lat: 30.101234,
    lng: 31.612345,
  };

  it('drops the staff name, the raw location and the moderation switch', () => {
    const out = toPublicUnit(unit) as Record<string, unknown>;
    expect(out).not.toHaveProperty('agent');
    expect(out).not.toHaveProperty('rawLocation');
    expect(out).not.toHaveProperty('publishToClient');
  });

  it('keeps aiFairPrice: it is the product, not a leak', () => {
    expect((toPublicUnit(unit) as Record<string, unknown>).aiFairPrice).toBe(5_700_000);
  });

  it('keeps the listing facts a buyer is reading', () => {
    const out = toPublicUnit(unit) as Record<string, unknown>;
    expect(out.code).toBe('MAD-S-2131');
    expect(out.segment).toBe('broker_buy');
  });

  it('moves the pin off the door and onto a ~200 m grid', () => {
    const out = toPublicUnit(unit) as Record<string, number>;
    expect(out.lat).not.toBe(unit.lat);
    expect(out.lng).not.toBe(unit.lng);
    expect(Math.abs(out.lat - unit.lat)).toBeLessThanOrEqual(PUBLIC_PIN_STEP_DEG / 2 + 1e-9);
    expect(Math.abs(out.lng - unit.lng)).toBeLessThanOrEqual(PUBLIC_PIN_STEP_DEG / 2 + 1e-9);
    expect(Math.round(out.lat / PUBLIC_PIN_STEP_DEG) * PUBLIC_PIN_STEP_DEG).toBeCloseTo(out.lat, 6);
  });

  it('does not invent a pin for a unit that has none', () => {
    // 0 is this codebase's existing "no pin" value; it is never snapped.
    expect(publicPin(0, 0)).toEqual({ lat: 0, lng: 0 });
    expect(publicPin(undefined, undefined)).toEqual({ lat: 0, lng: 0 });
    // half a pin cannot be placed on a map, so it is no pin
    expect(publicPin(30.1, null)).toEqual({ lat: 0, lng: 0 });
  });

  it('applies the same rule to the other spellings a payload uses', () => {
    const out = toPublicRecord({
      code: 'X-1',
      agentName: 'Karim Mansour',
      publishToClient: false,
      latitude: 30.101234,
      longitude: 31.612345,
    }) as Record<string, unknown>;
    expect(out).not.toHaveProperty('agentName');
    expect(out).not.toHaveProperty('publishToClient');
    expect(out.latitude).not.toBe(30.101234);
    expect(out.longitude).not.toBe(31.612345);
  });
});
