/**
 * THE PHOTO REQUEST LOOP: the states, and nothing else.
 * ─────────────────────────────────────────────────────
 * Owner rule, 2026-12-26 (chat 259326370): a client picks a unit with no photos,
 * a button asks whoever holds it for the photos AND whether it is available, and
 * the client learns the answer. A request that gets no reply must never look
 * like a request that was answered "not available".
 *
 * This module is the whole vocabulary of that loop and it is pure on purpose:
 * no database, no WhatsApp, no clock of its own. The route that creates a
 * request, the webhook that receives the answer, the sweep that expires it and
 * the page that shows it all call these functions, so the four cannot disagree
 * about what "waiting" means. Design and the two decisions still owed:
 * docs/PHOTO-REQUEST-LOOP.md.
 */

export const PHOTO_REQUEST_STATES = [
  /** The ask was recorded; the queue has not confirmed delivery yet. */
  'sent',
  /** The holder has it and has not answered. */
  'waiting',
  /** The holder said the unit is available, and the photos came back. */
  'answered_available',
  /** The holder said the unit is not available. */
  'answered_unavailable',
  /** The wait expired with no reply. NOT the same thing as unavailable. */
  'no_answer',
  /** A reply arrived that a machine could not read. A person decides. */
  'needs_person',
  /** Duplicate, or withdrawn by the client or an admin. */
  'cancelled',
] as const;

export type PhotoRequestState = (typeof PHOTO_REQUEST_STATES)[number];

/** States a request never leaves. */
const TERMINAL: ReadonlySet<PhotoRequestState> = new Set([
  'answered_available',
  'answered_unavailable',
  'no_answer',
  'cancelled',
]);

/**
 * The transitions, written out. Anything not listed is a bug in the caller, and
 * `transition()` throws rather than inventing a state the rest of the system
 * does not know how to draw.
 */
const ALLOWED: Record<PhotoRequestState, readonly PhotoRequestState[]> = {
  // 2026-12-26: `sent` means "we could not tell whether the ask went out", not
  // "we are still trying". A request that never became deliverable has to be
  // able to end; before this it was the one open state with no way out, so the
  // client's page said "we asked the holder" forever.
  sent: ['waiting', 'no_answer', 'cancelled'],
  waiting: ['answered_available', 'answered_unavailable', 'needs_person', 'no_answer', 'cancelled'],
  needs_person: ['answered_available', 'answered_unavailable', 'no_answer', 'cancelled'],
  answered_available: [],
  answered_unavailable: [],
  no_answer: [],
  cancelled: [],
};

export function isTerminal(state: PhotoRequestState): boolean {
  return TERMINAL.has(state);
}

export function canTransition(from: PhotoRequestState, to: PhotoRequestState): boolean {
  return ALLOWED[from].includes(to);
}

/** The next state, or a throw. Used by every writer of the row. */
export function transition(from: PhotoRequestState, to: PhotoRequestState): PhotoRequestState {
  if (!canTransition(from, to)) {
    throw new Error(`photo request: ${from} -> ${to} is not a transition`);
  }
  return to;
}

/**
 * THE SETTINGS, WITH DEFAULTS.
 *
 * The owner has not decided how long we wait before calling it unanswered, or
 * whether the client hears back on the site only or on WhatsApp as well. Both
 * are read here, once, so his answer is a value in the environment and not a
 * rewrite of the loop. The defaults are the conservative reading: wait two
 * days, tell the client on the site.
 */
export interface PhotoRequestSettings {
  /** Hours a request may sit in `waiting` before it becomes `no_answer`. */
  waitHours: number;
  /** Hours before the holder gets one reminder. 0 disables the reminder. */
  nudgeHours: number;
  /** Where the client hears about a change. */
  clientChannel: 'site' | 'site+whatsapp';
}

export const PHOTO_REQUEST_DEFAULTS: PhotoRequestSettings = {
  waitHours: 48,
  nudgeHours: 24,
  clientChannel: 'site',
};

function hours(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function readPhotoRequestSettings(
  env: Record<string, string | undefined> = process.env,
): PhotoRequestSettings {
  const channel = env.PHOTO_REQUEST_CLIENT_CHANNEL === 'site+whatsapp' ? 'site+whatsapp' : 'site';
  return {
    waitHours: hours(env.PHOTO_REQUEST_WAIT_HOURS, PHOTO_REQUEST_DEFAULTS.waitHours),
    nudgeHours: hours(env.PHOTO_REQUEST_NUDGE_HOURS, PHOTO_REQUEST_DEFAULTS.nudgeHours),
    clientChannel: channel,
  };
}

/** When a request created now stops waiting. */
export function expiresAt(createdAt: Date, settings: PhotoRequestSettings): Date {
  return new Date(createdAt.getTime() + settings.waitHours * 3_600_000);
}

/** True when a waiting request has run out of time. Only `waiting` expires. */
export function hasExpired(
  request: { state: PhotoRequestState; expiresAt: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (request.state !== 'waiting' || !request.expiresAt) return false;
  const at = request.expiresAt instanceof Date ? request.expiresAt : new Date(request.expiresAt);
  return Number.isFinite(at.getTime()) && at.getTime() <= now.getTime();
}

/** What the reply said, as far as a machine may read it. */
export type ReplyReading = 'available' | 'unavailable' | 'unclear';

/**
 * Read a holder's WhatsApp reply.
 *
 * Arabic first, because that is how these replies arrive. The negative is
 * checked before the positive on purpose: "مش متاح" contains "متاح", and a
 * classifier that reads the positive first would turn "not available" into
 * "available" on the one answer that matters most.
 *
 * Anything it cannot read is `unclear`, which moves the request to
 * `needs_person` and never to an answer. A wrong automatic answer to a client
 * is worse than a queue item.
 */
export function classifyReply(text: string): ReplyReading {
  const value = String(text ?? '')
    .normalize('NFKC')
    .toLowerCase();

  const unavailable = [
    'مش متاح', 'غير متاح', 'مش متاحة', 'غير متاحة', 'مش موجود', 'غير موجود',
    'مباع', 'اتباع', 'اتبيع', 'مباعة', 'اتأجرت', 'اتاجرت', 'مأجرة', 'مؤجرة',
    'محجوز', 'محجوزة', 'خلصت', 'راح', 'مش فاضية',
    'not available', 'unavailable', 'sold', 'rented', 'taken', 'no longer',
  ];
  const available = [
    'متاح', 'متاحة', 'متوفر', 'متوفرة', 'موجودة', 'فاضية', 'لسه موجودة',
    'available', 'still available', 'yes',
  ];

  if (unavailable.some((word) => value.includes(word))) return 'unavailable';
  if (available.some((word) => value.includes(word))) return 'available';
  return 'unclear';
}

/**
 * WHAT A REPLY DOES TO A REQUEST.
 *
 * Kept next to the reader so the two cannot disagree: the reading, and what a
 * reading is allowed to become. Photos without words are evidence that the
 * holder is engaging, not evidence that the unit is available, so they land in
 * needs_person with everything else a machine cannot read.
 */
export function nextStateForReply(reading: ReplyReading, mediaCount: number): PhotoRequestState {
  if (reading === 'available') return 'answered_available';
  if (reading === 'unavailable') return 'answered_unavailable';
  void mediaCount;
  return 'needs_person';
}

/** True when the state means the holder has answered (so `answered_at` is set). */
export function isAnswered(state: PhotoRequestState): boolean {
  return state === 'answered_available' || state === 'answered_unavailable';
}

/** What the client is shown for a state. Copy lives here so the loop speaks with one voice. */
export interface ClientView {
  headline: string;
  body: string;
  tone: 'waiting' | 'good' | 'bad';
  /** Offer other units from the same compound, and say why. */
  offerAlternatives: boolean;
  /** The unit may not be shown as on offer any more. */
  unitStillOffered: boolean;
}

export function clientView(state: PhotoRequestState, isAr: boolean): ClientView {
  switch (state) {
    case 'sent':
    case 'waiting':
    case 'needs_person':
      return {
        headline: isAr ? 'طلبنا صور الوحدة' : 'We asked for the photos',
        body: isAr
          ? 'طلبنا من مالك الوحدة صورها وتأكيد إنها متاحة. هنبلغك أول ما يرد.'
          : 'We asked the unit’s holder for its photos and for confirmation that it is available. We will tell you as soon as they answer.',
        tone: 'waiting',
        offerAlternatives: false,
        unitStillOffered: true,
      };
    case 'answered_available':
      return {
        headline: isAr ? 'الوحدة متاحة، والصور وصلت' : 'Available, and the photos are in',
        body: isAr
          ? 'أكد المالك إن الوحدة متاحة وبعت الصور. الوحدة معروضة دلوقتي بصورها.'
          : 'The holder confirmed the unit is available and sent the photos. The unit is now on the site with them.',
        tone: 'good',
        offerAlternatives: false,
        unitStillOffered: true,
      };
    case 'answered_unavailable':
      return {
        headline: isAr ? 'الوحدة دي مش متاحة' : 'This unit is not available',
        body: isAr
          ? 'المالك أكد إن الوحدة دي مش متاحة دلوقتي. دي وحدات تانية في نفس الكمبوند.'
          : 'The holder confirmed this unit is not available. Here are other units in the same compound.',
        tone: 'bad',
        offerAlternatives: true,
        unitStillOffered: false,
      };
    case 'no_answer':
      return {
        headline: isAr ? 'لسه مفيش رد من المالك' : 'No reply from the holder yet',
        body: isAr
          ? 'بعتنا للمالك ومستنيين ردّه. مش معنى السكوت إن الوحدة مش متاحة، وبنحاول تاني. دي وحدات تانية في نفس الكمبوند لحد ما نعرف.'
          : 'We asked the holder and are still waiting. Silence does not mean the unit is unavailable, and we keep trying. Here are other units in the same compound meanwhile.',
        tone: 'waiting',
        offerAlternatives: true,
        unitStillOffered: true,
      };
    case 'cancelled':
    default:
      return {
        headline: isAr ? 'الطلب ده اتقفل' : 'This request is closed',
        body: isAr
          ? 'الطلب ده مش شغال دلوقتي. لو محتاج الوحدة، ابعته تاني.'
          : 'This request is no longer open. If you still want the unit, ask again.',
        tone: 'waiting',
        offerAlternatives: false,
        unitStillOffered: true,
      };
  }
}
