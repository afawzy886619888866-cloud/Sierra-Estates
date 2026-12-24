/**
 * A claim is not the ingest's to overwrite. Neither is a park.
 *
 * WHY THIS IS ITS OWN FILE (2026-12-24). The queue pump used to skip only rows in
 * status 'claimed', so every other row took the classification the pass had just
 * built - including a row parked in 'waiting' with a reason, which the
 * classification turned straight back into 'queued'. That made the executor's
 * attempt ceiling unwinnable: the executor parked cline-automation past five
 * attempts, the next pump pass re-queued it, the executor claimed it again
 * (attempts + 1), parked it again, and the two took turns 24 times while every
 * fire read as a success and every one of them called a model.
 *
 * A park is a decision somebody made. A pass that cannot change the outcome must
 * not undo it. A parked row leaves that state when a person moves it, or when a
 * success run closes it through work_queue_resolve_failure - never by being
 * re-queued.
 *
 * Do not "fix" this back into an unconditional upsert. The reason this exists is
 * the reason the row stopped being work in the first place.
 *
 * It lives here, with no imports, because both ingest callers share the rule and
 * the rule is worth a test of its own.
 */
export function untouchedByIngest(prior: {
  status: string;
  stop_reason: string | null;
}): 'claimed' | 'parked' | null {
  if (prior.status === 'claimed') return 'claimed';
  if (prior.status === 'waiting' && prior.stop_reason) return 'parked';
  return null;
}
