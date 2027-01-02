/**
 * When an admin listing edit counts as a person confirming the unit is still
 * available.
 *
 * WHY (2026-12-31). reconfirmed_at is the date the public card prints as
 * "Checked <date>", and it is one of the two anchors the freshness window counts
 * from (lib/inventory/freshness.ts). It had no writer in the product at all: its
 * three rows were migration 147's own grace backfill, so the only way to move it
 * was SQL by hand. A date that no person can set is not a confirmation, it is a
 * column.
 *
 * The rule is deliberately narrow. It fires on ONE thing: an availability edit
 * that states the unit IS available. A rename, a price change or a photo edit
 * carries no availability field and cannot move the clock. A stamp that fires on
 * any edit would be a lie that looks like maintenance — a fresh 30-day clock on
 * a unit nobody looked at.
 *
 * The words that count are the ones this system already uses to mean available:
 * `available`, and the two Arabic forms the sheet reader treats as available
 * (lib/inventory/fetch-sheet.ts:63). Anything else — including 'sold', 'rented'
 * and the rest of LISTING_GONE_STATUSES — is not a confirmation.
 *
 * WHICH FIELD IT READS (2026-12-31, second correction). It reads BOTH `status`
 * and `availability`, because that is what the product actually sends and
 * because the gone rule already does: isListingGone checks row.status and
 * row.availability for the same reason. The first version read only
 * `availability`, and no screen in the console sends that field — Inventory
 * Command's status control sends `{"status": "..."}` — so the stamp would have
 * fired from nowhere while the route answered 200 and the card looked right.
 *
 * No database in here on purpose: this is the part worth testing, and it can be
 * tested without a client.
 */

/** The availability values that mean "a person says this unit is available". */
export const CONFIRMED_AVAILABLE = ['available', 'متاح', 'متاحة'] as const;

export interface ReconfirmActor {
  uid?: string | null;
  email?: string | null;
  access?: string | null;
}

export interface ReconfirmInput {
  /** The patch as the caller sent it (before any column mapping). */
  patch: Record<string, unknown>;
  /** Free text a person may attach to the confirmation. */
  note?: unknown;
  actor?: ReconfirmActor;
  /** Injected so a test can pin the moment; the route passes the real clock. */
  now?: Date;
}

export interface ReconfirmStamp {
  reconfirmedAt: string;
  reconfirmNote: string;
  /** The audit action written beside the update. */
  action: 'listing.reconfirmed';
  /** The availability value that triggered it, as it was sent (status or availability). */
  availability: string;
}

/**
 * The stamp to write for this edit, or null when this edit is not a confirmation.
 *
 * Null is the common case and that is the point: most edits say nothing about
 * availability.
 */
export function reconfirmStampFor({ patch, note, actor = {}, now = new Date() }: ReconfirmInput): ReconfirmStamp | null {
  // `status` first: it is the field the console actually sends.
  const raw = typeof patch?.status === 'string' ? patch.status : patch?.availability;
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  if (!(CONFIRMED_AVAILABLE as readonly string[]).includes(value.toLowerCase())) return null;

  const noteText = typeof note === 'string' ? note.trim() : '';
  const who = [actor.email, actor.uid, actor.access].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  return {
    reconfirmedAt: now.toISOString(),
    reconfirmNote: noteText || `Confirmed available by ${who[0] ?? 'a signed-in person'} in the admin listing edit`,
    action: 'listing.reconfirmed',
    availability: value,
  };
}

/** The audit_logs row for a confirmation, in the shape the other admin routes use. */
export function reconfirmAuditRow(id: string, stamp: ReconfirmStamp, actor: ReconfirmActor = {}) {
  return {
    actorUid: actor.uid ?? null,
    action: stamp.action,
    target: `listings:${id}`,
    after: {
      reconfirmedAt: stamp.reconfirmedAt,
      reconfirmNote: stamp.reconfirmNote,
      availability: stamp.availability,
      actor: actor.email ?? actor.access ?? null,
    },
    createdAt: stamp.reconfirmedAt,
  };
}
