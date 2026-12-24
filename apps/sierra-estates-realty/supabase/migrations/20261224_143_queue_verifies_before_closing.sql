-- 143 — a row closes only on evidence, and closing without proof needs a name.
--
-- WHY (2026-12-24). lib/server/work-ingest.ts closed every row whose job was
-- missing from the batch it had just built, wrote "no success row, no live read"
-- as the note, and read nothing: not automation_runs, not failed_orchestrations.
-- Six rows closed that way in one day. Two of them - cron:agent-fleet and
-- cron:job-liveness - were closed six and fourteen minutes after their own
-- failure, with the failure still open on the board. The ingest had the answer in
-- the DLQ it already writes to, and read neither source.
--
-- THE RULE (owner decision, relayed by main, 2026-12-24):
--   1. For each row the ingest no longer sees, it does one read of that job's own
--      automation_runs rows, newest first.
--   2. Newest run is a success after the failure: close as finished, with the run
--      id and its started_at in evidence. This is the only close the ingest may
--      perform.
--   3. Newest run is a failure, or there are no runs, or the job is not scheduled
--      any more: do not close. The row stays open with the run that was found.
--   4. `closed_unverified` is written by nobody automatic. It is reachable only
--      when a person dismisses a row, and the row carries their name.
--
-- So this migration does three things: it adds the waiting reason the ingest now
-- uses, it makes a dismissal the only writer of closed_unverified, and it gives
-- that dismissal one path (work_queue_dismiss) so the name cannot be skipped.
--
-- NOT APPLIED. DDL on production is Ahmed's call.

-- 1. The reason list learns recovery_unverified.
ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_reason_known;
ALTER TABLE public.work_queue ADD CONSTRAINT work_queue_reason_known CHECK (
  stop_reason IS NULL OR stop_reason IN (
    'needs_ahmed_decision',
    'needs_a_person',
    'blocked_station',
    'blocked_third_party',
    'no_next_action',
    'worker_died',
    'standing_job',
    'model_malformed',
    'recovery_unverified',
    'finished',
    'closed_unverified'
  )
);

-- 2. A waiting row may carry the new reason, and it still needs a written note.
ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_stop_needs_a_reason;
ALTER TABLE public.work_queue ADD CONSTRAINT work_queue_stop_needs_a_reason CHECK (
  (status IN ('queued', 'claimed') AND stop_reason IS NULL AND stop_note IS NULL)
  OR
  (status = 'waiting'
    AND stop_reason IN (
      'needs_ahmed_decision', 'needs_a_person', 'blocked_station', 'blocked_third_party',
      'no_next_action', 'worker_died', 'standing_job', 'recovery_unverified'
    )
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
  OR
  (status = 'done'
    AND stop_reason IN ('finished', 'closed_unverified')
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
);

-- 3. A dismissal carries the name of the person who dismissed it.
ALTER TABLE public.work_queue ADD COLUMN IF NOT EXISTS dismissed_by TEXT;
ALTER TABLE public.work_queue ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ;

ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_dismissal_has_a_name;
-- NOT VALID, and the reason matters (2026-12-24). Five rows were closed as
-- closed_unverified by the ingest before this rule existed, and none of them
-- carries a name, because no person dismissed them - that is the bug this
-- migration is about. Adding the constraint as VALID would fail on those five;
-- backfilling a name would invent a person's decision, which is worse than the
-- bug. NOT VALID applies the rule to every row written from now on and leaves
-- the five historical rows untouched and visible on the board, where they belong
-- until a person actually dismisses them through work_queue_dismiss.
ALTER TABLE public.work_queue ADD CONSTRAINT work_queue_dismissal_has_a_name CHECK (
  stop_reason <> 'closed_unverified'
  OR (dismissed_by IS NOT NULL AND length(btrim(dismissed_by)) > 0 AND dismissed_at IS NOT NULL)
) NOT VALID;

COMMENT ON COLUMN public.work_queue.dismissed_by IS
  'Who dismissed this row. Required on every closed_unverified row (migration 143): the state means "a person decided this does not need doing", so it carries that person''s name. The ingest may no longer write it.';

COMMENT ON COLUMN public.work_queue.stop_reason IS
  'Why a row is not being worked on. finished = something checked and the check is on the row (the ingest may now write this only with a success run in evidence). recovery_unverified = the job stopped appearing as a failure and nothing has verified that it recovered; the row stays open with the run that was found. closed_unverified = a person dismissed it, and their name is on the row (migration 143).';

-- 4. The one path that may write closed_unverified.
--
--    It does not take a claim token: a row being dismissed is usually not claimed,
--    and requiring the token would make dismissal impossible for exactly the rows
--    nobody is working. The name is the guard instead, and the constraint above
--    makes it impossible to write the state without one.
CREATE OR REPLACE FUNCTION public.work_queue_dismiss(
  p_id UUID,
  p_by TEXT,
  p_note TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.work_queue;
BEGIN
  IF p_by IS NULL OR length(btrim(p_by)) = 0 THEN
    RAISE EXCEPTION 'a dismissal needs the name of the person dismissing it';
  END IF;
  IF p_note IS NULL OR length(btrim(p_note)) = 0 THEN
    RAISE EXCEPTION 'a dismissal needs a sentence saying why it does not need doing';
  END IF;

  UPDATE public.work_queue
     SET status = 'done',
         stop_reason = 'closed_unverified',
         stop_note = btrim(p_note),
         dismissed_by = btrim(p_by),
         dismissed_at = now(),
         closed_at = now(),
         updated_at = now(),
         claimed_by = NULL,
         claim_token = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL
   WHERE id = p_id
     AND status <> 'done'
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'no open row % to dismiss', p_id;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

COMMENT ON FUNCTION public.work_queue_dismiss(UUID, TEXT, TEXT) IS
  'The only writer of closed_unverified (migration 143). Requires the person''s name and a sentence. Replaces the ingest''s old habit of closing rows it never checked.';

-- Nothing is rewritten and no row is deleted. The six rows already closed this way
-- stay as they are: main asked for them to be reported, not reopened.
