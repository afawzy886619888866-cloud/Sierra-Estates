/**
 * The five words the availability control shows, and the statuses the database
 * can actually hold.
 *
 * WHY (2026-12-31, second pass). The control offered Available, Under Offer,
 * Sold, Rented and On Hold. The mapper that turns a console patch into columns
 * knew only Active, Review, Sold and Archived, and clamped anything it did not
 * know to 'active' — so selecting Rented wrote 'active' while the screen said
 * Rented, and updated_at moved, which made it look like it had worked. A silent
 * wrong write is worse than the broken write it replaced: the broken one left
 * the row alone, this one left a trail that reads as success.
 *
 * THE RULE: a control that cannot honour the value it displays must refuse, not
 * clamp. So this module answers three ways — a status to write, a value that is
 * already a status, or a refusal that names what the control can set.
 *
 * On Hold has no honest landing place: public.listings has no 'hold' status, and
 * calling it pending or draft would be a guess dressed as a mapping. It refuses
 * until someone decides what On Hold means in this schema.
 */

/** The words this control displays, and the status each one means. */
export const CONSOLE_STATUS_LABELS = ['Available', 'Under Offer', 'Sold', 'Rented'] as const;

const LABEL_TO_DB: Record<string, string> = {
  available: 'active',
  'under offer': 'pending',
  sold: 'sold',
  rented: 'rented',
};

/** The statuses the deployed table admits (see LIVE_SAFE_STATUS in the mapper). */
export const STORABLE_STATUSES = ['active', 'pending', 'sold', 'rented', 'archived', 'draft'] as const;

export type StatusDecision =
  | { ok: true; status: string; label: string }
  | { ok: false; reason: string };

/**
 * What to write for a value the console sent, or why it cannot be written.
 *
 * Accepts either a label the control displays or a status the table already
 * stores, so a caller that speaks columns is not forced through the labels.
 */
export function statusForLabel(value: unknown): StatusDecision {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) {
    return { ok: false, reason: 'No availability value was sent, so nothing was saved.' };
  }
  const lower = raw.toLowerCase();
  const mapped = LABEL_TO_DB[lower] ?? (STORABLE_STATUSES.includes(lower as never) ? lower : null);
  if (mapped) {
    return { ok: true, status: mapped, label: raw };
  }
  const settable = CONSOLE_STATUS_LABELS.join(', ');
  return {
    ok: false,
    reason:
      `"${raw}" is not an availability this control can set, so nothing was saved. ` +
      `It can set ${settable} — the table has no status for "${raw}".`,
  };
}
