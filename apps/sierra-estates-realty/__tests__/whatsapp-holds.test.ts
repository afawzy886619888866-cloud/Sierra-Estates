/**
 * The photo-sweep hold (2026-12-26).
 *
 * The owner has not decided whether owners may be messaged, so the sweep is
 * held by default. These tests pin the two things that would quietly break it:
 * a missing or misspelled value must keep the hold, and only the sweep's own
 * kinds are covered - the hold must not stop every other WhatsApp job.
 */
import { PHOTO_SWEEP_KINDS, isHeldWhatsAppKind, photoSweepHeld } from '@/lib/server/whatsapp-holds';

describe('photo sweep hold', () => {
  it('is held when nothing is configured', () => {
    expect(photoSweepHeld({})).toBe(true);
  });

  it('stays held on an empty, misspelled or unexpected value', () => {
    expect(photoSweepHeld({ WHATSAPP_PHOTO_SWEEP: '' })).toBe(true);
    expect(photoSweepHeld({ WHATSAPP_PHOTO_SWEEP: 'relase' })).toBe(true);
    expect(photoSweepHeld({ WHATSAPP_PHOTO_SWEEP: 'false' })).toBe(true);
    expect(photoSweepHeld({ WHATSAPP_PHOTO_SWEEP: 'off' })).toBe(true);
  });

  it('releases only on the exact value', () => {
    expect(photoSweepHeld({ WHATSAPP_PHOTO_SWEEP: 'release' })).toBe(false);
    expect(photoSweepHeld({ WHATSAPP_PHOTO_SWEEP: ' RELEASE ' })).toBe(false);
  });

  it('covers the sweep kinds and nothing else', () => {
    for (const kind of PHOTO_SWEEP_KINDS) {
      expect(isHeldWhatsAppKind(kind, {})).toBe(true);
    }
    expect(isHeldWhatsAppKind('general-outreach', {})).toBe(false);
    expect(isHeldWhatsAppKind('owner-negotiation', {})).toBe(false);
    expect(isHeldWhatsAppKind(undefined, {})).toBe(false);
    expect(isHeldWhatsAppKind(null, {})).toBe(false);
  });

  it('lets the kinds through once released', () => {
    const released = { WHATSAPP_PHOTO_SWEEP: 'release' };
    for (const kind of PHOTO_SWEEP_KINDS) {
      expect(isHeldWhatsAppKind(kind, released)).toBe(false);
    }
  });
});
