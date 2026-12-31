/** @jest-environment node */
import { sourceOf } from '@/app/(en)/api/admin/units-studio/route';

/**
 * The studio's source labels (owner instruction 2026-12-19). He wants every
 * unit to say where it came from, in his words: owner, broker, WhatsApp — and
 * Property Finder named as itself rather than folded into broker.
 *
 * These are the live channel values, measured on 2026-12-19, not invented
 * examples: Direct Owner, Broker Network, whatsapp_usb_import,
 * whatsapp_cable_import, whatsapp_broker, whatsapp_inbound_spy, whatsapp_owner,
 * property_finder, property-finder, sheets, master_xlsx, Internal Team.
 */
describe('sourceOf', () => {
  it('reads a direct owner row as an owner', () => {
    expect(sourceOf('Direct Owner').key).toBe('owner');
    expect(sourceOf('OWNER').key).toBe('owner');
    expect(sourceOf('مالك').key).toBe('owner');
  });

  it('keeps WhatsApp as its own category, and WhatsApp owner as owner', () => {
    expect(sourceOf('whatsapp_usb_import').key).toBe('whatsapp');
    expect(sourceOf('whatsapp_cable_import').key).toBe('whatsapp');
    expect(sourceOf('whatsapp_broker').key).toBe('whatsapp');
    expect(sourceOf('whatsapp_inbound_spy').key).toBe('whatsapp');
    // The one channel that actually says owner keeps the owner tab, and its
    // label says both, so nobody mistakes it for a direct owner.
    expect(sourceOf('whatsapp_owner').key).toBe('owner');
    expect(sourceOf('whatsapp_owner').labelEn).toBe('WhatsApp · owner');
  });

  it('names Property Finder instead of calling it a broker', () => {
    expect(sourceOf('property_finder').key).toBe('portal');
    expect(sourceOf('property-finder').key).toBe('portal');
    expect(sourceOf('dubizzle').key).toBe('portal');
  });

  it('reads broker and agent channels as brokers', () => {
    expect(sourceOf('Broker Network').key).toBe('broker');
    expect(sourceOf('broker').key).toBe('broker');
    expect(sourceOf('Internal Team').key).toBe('broker');
  });

  it('keeps sheet imports separate from owners and brokers', () => {
    expect(sourceOf('sheets').key).toBe('sheet');
    expect(sourceOf('master_xlsx').key).toBe('sheet');
    // A sheet import is a pipeline, not a source: calling it owner-direct would
    // be a claim he cannot defend.
    expect(sourceOf('sheets').key).not.toBe('owner');
  });

  it('reads a unit the owner registered himself as an owner', () => {
    expect(sourceOf('easy-listing').key).toBe('owner');
    expect(sourceOf('easy_listing').key).toBe('owner');
    expect(sourceOf('easy-listing').labelEn).toBe('owner · easy listing');
  });

  it('never returns an empty label, and never guesses', () => {
    expect(sourceOf(null).key).toBe('other');
    expect(sourceOf('').key).toBe('other');
    const unknown = sourceOf('some_new_pipeline');
    expect(unknown.key).toBe('other');
    // The raw value is shown rather than replaced with a guess.
    expect(unknown.labelEn).toBe('some_new_pipeline');
  });
});
