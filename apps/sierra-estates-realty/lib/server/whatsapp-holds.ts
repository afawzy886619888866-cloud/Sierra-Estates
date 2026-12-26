import 'server-only';

/**
 * WHATSAPP HOLDS (2026-12-26, owner decision pending).
 *
 * The photo sweep is the only thing in this system that messages an owner in
 * bulk, and it is the only kind that was reachable from an anonymous GET. The
 * owner has not decided whether owners should be messaged at all yet, so until
 * he does, nothing of that kind may leave - not the rows already queued, and
 * not the ones a sweep would add.
 *
 * THE HOLD IS THE DEFAULT AND THE CODE, NOT A DATABASE FLAG. A flag row is a
 * second thing to keep true; a constant that has to be changed in a reviewed
 * commit cannot be flipped by a stray request, a restart, or a config drift.
 * Releasing it is `WHATSAPP_PHOTO_SWEEP=release`, an explicit value, so a typo
 * or an empty string keeps the hold.
 *
 * NOTHING IS DELETED AND NO TEXT IS EDITED. A held row keeps its status, its
 * body and its place in the queue; the drain simply will not pick it up.
 */
export const PHOTO_SWEEP_KINDS = ['auto-photo-sweep', 'auto-photo-sweep-grouped'] as const;

export type PhotoSweepKind = (typeof PHOTO_SWEEP_KINDS)[number];

/** True while the photo sweep is held. Held unless the value says otherwise. */
export function photoSweepHeld(env: Record<string, string | undefined> = process.env): boolean {
  return String(env.WHATSAPP_PHOTO_SWEEP ?? 'hold').trim().toLowerCase() !== 'release';
}

/**
 * Is this queue row one the hold covers?
 *
 * `kind` lives in the row's metadata (`metadata.kind`), which is what the
 * enqueue side writes; anything without a kind is not a sweep row.
 */
export function isHeldWhatsAppKind(
  kind: unknown,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!photoSweepHeld(env)) return false;
  return (PHOTO_SWEEP_KINDS as readonly string[]).includes(String(kind ?? ''));
}
