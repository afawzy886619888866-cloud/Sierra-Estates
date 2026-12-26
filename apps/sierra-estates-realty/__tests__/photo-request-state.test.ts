/**
 * The photo request loop's vocabulary (owner rule, 2026-12-26, chat 259326370).
 *
 * These pin the three things that would quietly hurt a client if they drifted:
 *   - a request with no reply never renders as an answer;
 *   - a reply that says "not available" is never read as available;
 *   - the wait and the client channel are settings, not hardcoded numbers.
 */
import {
  PHOTO_REQUEST_DEFAULTS,
  canTransition,
  classifyReply,
  clientView,
  expiresAt,
  hasExpired,
  isTerminal,
  isAnswered,
  nextStateForReply,
  readPhotoRequestSettings,
  transition,
} from '@/lib/inventory/photo-request-state';

describe('photo request states', () => {
  it('moves only along the transitions the design names', () => {
    expect(transition('sent', 'waiting')).toBe('waiting');
    expect(transition('waiting', 'answered_available')).toBe('answered_available');
    expect(transition('waiting', 'no_answer')).toBe('no_answer');
    // Every open state can end, not only `waiting` (2026-12-26).
    expect(transition('sent', 'no_answer')).toBe('no_answer');
    expect(transition('needs_person', 'no_answer')).toBe('no_answer');
    expect(transition('needs_person', 'answered_unavailable')).toBe('answered_unavailable');
    expect(() => transition('answered_available', 'waiting')).toThrow();
    expect(() => transition('no_answer', 'answered_available')).toThrow();
    expect(canTransition('sent', 'answered_available')).toBe(false);
  });

  it('knows which states are terminal', () => {
    expect(isTerminal('answered_available')).toBe(true);
    expect(isTerminal('no_answer')).toBe(true);
    expect(isTerminal('waiting')).toBe(false);
    expect(isTerminal('needs_person')).toBe(false);
  });
});

describe('the wait is a setting', () => {
  it('expires only a waiting request, and only after the wait', () => {
    const created = new Date('2026-12-26T00:00:00.000Z');
    const at = expiresAt(created, PHOTO_REQUEST_DEFAULTS);
    expect(at.toISOString()).toBe('2026-12-28T00:00:00.000Z');

    const request = { state: 'waiting' as const, expiresAt: at };
    expect(hasExpired(request, new Date('2026-12-27T23:59:00.000Z'))).toBe(false);
    expect(hasExpired(request, new Date('2026-12-28T00:00:01.000Z'))).toBe(true);
    // An answered request never expires into no_answer.
    expect(hasExpired({ state: 'answered_available', expiresAt: at }, new Date('2027-01-30T00:00:00.000Z'))).toBe(false);
  });

  it('reads the settings, and falls back rather than trusting garbage', () => {
    expect(readPhotoRequestSettings({})).toEqual(PHOTO_REQUEST_DEFAULTS);
    expect(readPhotoRequestSettings({ PHOTO_REQUEST_WAIT_HOURS: '72' }).waitHours).toBe(72);
    expect(readPhotoRequestSettings({ PHOTO_REQUEST_WAIT_HOURS: 'soon' }).waitHours).toBe(48);
    expect(readPhotoRequestSettings({ PHOTO_REQUEST_CLIENT_CHANNEL: 'site+whatsapp' }).clientChannel).toBe('site+whatsapp');
    expect(readPhotoRequestSettings({ PHOTO_REQUEST_CLIENT_CHANNEL: 'email' }).clientChannel).toBe('site');
  });
});

describe('reading the holder’s reply', () => {
  it('reads the negative before the positive', () => {
    expect(classifyReply('الوحدة مش متاحه خلاص')).toBe('unavailable');
    expect(classifyReply('مش موجودة، اتباعت')).toBe('unavailable');
    expect(classifyReply('Sorry, it is sold')).toBe('unavailable');
  });

  it('reads a plain yes', () => {
    expect(classifyReply('متاحة ولسه موجودة')).toBe('available');
    expect(classifyReply('الوحدة متاحه')).toBe('available');
    expect(classifyReply('yes still available')).toBe('available');
  });

  it('refuses to guess', () => {
    expect(classifyReply('هبعتلك الصور بكرة')).toBe('unclear');
    expect(classifyReply('')).toBe('unclear');
  });
});

describe('what the client is told', () => {
  it('never shows a request with no answer as an answer', () => {
    const waiting = clientView('waiting', false);
    const noAnswer = clientView('no_answer', false);
    const unavailable = clientView('answered_unavailable', false);
    expect(waiting.tone).toBe('waiting');
    expect(noAnswer.tone).toBe('waiting');
    expect(unavailable.tone).toBe('bad');
    expect(noAnswer.unitStillOffered).toBe(true);
    expect(unavailable.unitStillOffered).toBe(false);
    expect(noAnswer.offerAlternatives).toBe(true);
    expect(unavailable.body).toContain('not available');
  });

  it('speaks Arabic when the page is Arabic', () => {
    expect(clientView('answered_unavailable', true).headline).toBe('الوحدة دي مش متاحة');
    expect(clientView('waiting', true).body).toContain('هنبلغك');
  });
});

describe('what a reply is allowed to become', () => {
  it('turns a reading into exactly one state', () => {
    expect(nextStateForReply('available', 3)).toBe('answered_available');
    expect(nextStateForReply('unavailable', 0)).toBe('answered_unavailable');
    expect(nextStateForReply('unclear', 0)).toBe('needs_person');
  });

  it('does not read photos without words as an answer', () => {
    // A holder who sends pictures but says nothing has not said the unit is
    // available. A person confirms that; the machine does not guess.
    expect(nextStateForReply('unclear', 4)).toBe('needs_person');
  });

  it('marks only the answered states as answered', () => {
    expect(isAnswered('answered_available')).toBe(true);
    expect(isAnswered('answered_unavailable')).toBe(true);
    expect(isAnswered('no_answer')).toBe(false);
    expect(isAnswered('needs_person')).toBe(false);
  });
});
