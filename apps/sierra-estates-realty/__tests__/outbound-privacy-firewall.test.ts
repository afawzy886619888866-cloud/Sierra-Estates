/**
 * The outbound privacy firewall, tested rather than read.
 *
 * The rule: an owner's phone, an owner's name and an internal note never travel
 * to a client - not in a Leila reply, not in a brochure, not in a public code
 * page. These tests put the three kinds of PII into text that a naive pipeline
 * would send, and assert both that the sanitizer removes them and that the
 * detector still sees them when it does not.
 */
import {
  PUBLIC_CONTACT_PHONE,
  findOwnerPii,
  isSafeToSend,
  phoneVariants,
  sanitizeOutboundText,
} from '@/lib/server/outbound-privacy-firewall';

const context = {
  ownerPhones: ['+201001234567', '01031234567'],
  ownerNames: ['Mahmoud El-Sayed', 'محمود السيد'],
  privateNotes: ['Owner wants 4.2M cash, will not go lower, do not share'],
};

describe('outbound privacy firewall', () => {
  it('replaces every spelling of an owner phone with the public line', () => {
    const text = 'كلم المالك على 01001234567 أو +201001234567 أو 201001234567';
    const clean = sanitizeOutboundText(text, context);
    expect(clean).not.toContain('1001234567');
    expect(clean).toContain(PUBLIC_CONTACT_PHONE);
    expect(findOwnerPii(clean, context)).toEqual([]);
  });

  it('replaces an owner name in Arabic and in English', () => {
    const text = 'الوحدة بتاعة محمود السيد، وصاحبها Mahmoud El-Sayed مش مستعجل';
    const clean = sanitizeOutboundText(text, context);
    expect(clean).not.toContain('محمود السيد');
    expect(clean.toLowerCase()).not.toContain('mahmoud');
    expect(clean).toContain('مالك الوحدة');
  });

  it('removes an internal note whole, not half of it', () => {
    const text = 'السعر 4.2 مليون. Owner wants 4.2M cash, will not go lower, do not share. متاح للمعاينة.';
    const clean = sanitizeOutboundText(text, context);
    expect(clean.toLowerCase()).not.toContain('will not go lower');
    expect(clean).not.toContain('4.2M cash');
    expect(clean).toContain('متاح للمعاينة');
  });

  it('catches an unknown owner phone by shape, not only by the list', () => {
    const clean = sanitizeOutboundText('اتصل على 01555667788', {});
    expect(clean).toBe(`اتصل على ${PUBLIC_CONTACT_PHONE}`);
  });

  it('leaves the public line alone', () => {
    const text = `فريق Sierra Estates ${PUBLIC_CONTACT_PHONE} في خدمتك`;
    expect(sanitizeOutboundText(text, context)).toBe(text);
  });

  it('the detector names the kind of leak without printing the value', () => {
    const violations = findOwnerPii('كلم المالك 01031234567', context);
    expect(violations).toHaveLength(1);
    expect(violations[0].kind).toBe('owner_phone');
    expect(JSON.stringify(violations)).not.toContain('01031234567');
  });

  it('isSafeToSend is false for each of the three kinds', () => {
    expect(isSafeToSend('01001234567', context)).toBe(false);
    expect(isSafeToSend('محمود السيد', context)).toBe(false);
    expect(isSafeToSend('Owner wants 4.2M cash, will not go lower, do not share', context)).toBe(false);
    expect(isSafeToSend('شقة 3 غرف في ميفيدا، 15000 جنيه شهرياً', context)).toBe(true);
  });

  it('phoneVariants covers the spellings a sheet column actually holds', () => {
    const variants = phoneVariants('+201001234567');
    expect(variants).toContain('201001234567');
    expect(variants).toContain('01001234567');
    expect(variants).toContain('1001234567');
  });
});
