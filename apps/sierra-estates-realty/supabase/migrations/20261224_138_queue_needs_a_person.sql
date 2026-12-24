-- 2026-12-24. needs_a_person: the loop stopped trying and a person has to change
-- something.
--
-- WHY. Two rows had been attempted 18 and 19 times, an hour apart, with a code
-- change as their next action. The executor kept requeueing them, so the queue
-- looked busy and the work never moved; a sixth attempt at a row five attempts
-- could not finish is a heartbeat, not work. The executor now closes a row at the
-- ceiling with the change it needs written on it, and this is the reason that
-- close uses.
--
-- It is NOT needs_ahmed_decision: that one is a question only the owner can
-- answer. This one is work somebody has to do, so it lands in waiting_on_outside
-- and never in the lane that asks him for a decision.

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
    'finished',
    'closed_unverified'
  )
);

ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_stop_needs_a_reason;
ALTER TABLE public.work_queue ADD CONSTRAINT work_queue_stop_needs_a_reason CHECK (
  (status IN ('queued', 'claimed') AND stop_reason IS NULL AND stop_note IS NULL)
  OR
  (status = 'waiting'
    AND stop_reason IN ('needs_ahmed_decision', 'needs_a_person', 'blocked_station', 'blocked_third_party', 'no_next_action', 'worker_died', 'standing_job')
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
  OR
  (status = 'done'
    AND stop_reason IN ('finished', 'closed_unverified')
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
);

COMMENT ON COLUMN public.work_queue.stop_reason IS
  'Why the row stopped. needs_ahmed_decision waits on the owner''s answer; needs_a_person waits on somebody changing something, after the loop stopped trying (2026-12-24, migration 138).';
