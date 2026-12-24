-- 2026-12-24 — a row may close because the report stopped, but it may not call
-- that finished.
--
-- WHY. The queue ingest closed a row as `finished` when its failure record
-- stopped, with the evidence "automation_runs stopped reporting X as a repeated
-- failure". On 2026-12-24 at 09:31:01Z that closed cron:research-sweep as
-- finished while research-sweep was still genuinely broken. The finished number
-- then read as progress, and the row asserted a fix nobody had checked.
--
-- THE RULE (owner decision, relayed by main, 2026-12-24):
--   1. A row closes as finished only when the condition was re-checked and shown
--      false, with the artifact written into evidence.
--   2. Absence of a failure record is not evidence the failure is gone.
--   3. When absence is all there is, the row still closes, as closed_unverified,
--      naming the observation that is missing.
--   4. The ingest may open, requeue, or close as closed_unverified. Only a worker
--      reporting what it did may write finished.
--   5. finished keeps its meaning: something checked, and the check is on the row.
--
-- Nothing is deleted and no history is rewritten: every moved row keeps its
-- original evidence verbatim and gains one appended line.

-- 1. The reason list learns the new value.
ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_reason_known;
ALTER TABLE public.work_queue ADD CONSTRAINT work_queue_reason_known CHECK (
  stop_reason IS NULL OR stop_reason IN (
    'needs_ahmed_decision',
    'blocked_station',
    'blocked_third_party',
    'no_next_action',
    'worker_died',
    'standing_job',
    'finished',
    'closed_unverified'
  )
);

-- 2. A done row may be closed_unverified, and it still needs a written reason.
ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_stop_needs_a_reason;
ALTER TABLE public.work_queue ADD CONSTRAINT work_queue_stop_needs_a_reason CHECK (
  (status IN ('queued', 'claimed') AND stop_reason IS NULL AND stop_note IS NULL)
  OR
  (status = 'waiting'
    AND stop_reason IN ('needs_ahmed_decision', 'blocked_station', 'blocked_third_party', 'no_next_action', 'worker_died', 'standing_job')
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
  OR
  (status = 'done'
    AND stop_reason IN ('finished', 'closed_unverified')
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
);

COMMENT ON COLUMN public.work_queue.stop_reason IS
  'Why a row is not being worked on. finished = a worker checked and the check is on the row. closed_unverified = closed because the only thing available was the absence of a report; it names what was never checked and is never counted as finished. Added 2026-12-24 (migration 137).';

-- 3. The one-time pass. Deterministic, reversible by hand, nothing deleted.
--
--    a. Every cron row the ingest closed on absence of a report moves to
--       closed_unverified. Original evidence kept verbatim, one line appended,
--       and the old reason recorded in the note so the move can be undone by
--       hand: `[old stop_reason=finished]`.
--
-- 2026-12-24, second pass: the move and its record are ONE block.
--
-- They were a statement-level CTE - `WITH moved AS (UPDATE ... RETURNING ...)` -
-- followed by `DO $$ ... $$`. A CTE belongs to the statement that declares it,
-- and a DO block is a statement of its own: it cannot see `moved`. The two were
-- therefore sent as a single statement, `WITH ... ) DO $$`, and the database
-- answered
--
--   42601: syntax error at or near "DO", LINE 82
--
-- at 13:11Z on 2026-12-24, which stopped the chain: 137 was not recorded and 138
-- never ran. Nothing about the move changes here. The UPDATE is the same UPDATE
-- on the same rows with the same evidence appended; it now sits inside the block
-- that counts it, which is the only place a count of it can be read.
--
-- Recording the move must never abort the migration: the ledger's shape is not
-- this migration's business, and a NOT NULL added later would otherwise roll the
-- whole thing back.
DO $$
DECLARE moved_count int;
BEGIN
  WITH moved AS (
    UPDATE public.work_queue
       SET stop_reason = 'closed_unverified',
           stop_note =
             stop_note
             || E'\n[2026-12-24] closed_unverified: the failure record stopping is not evidence the condition was fixed; nothing re-checked it.'
             || E'\n[old stop_reason=finished]',
           evidence =
             evidence
             || E'\n[2026-12-24] moved from finished to closed_unverified. The only proof was the absence of a failure report. Missing: any check that the condition is false.',
           updated_at = now()
     WHERE status = 'done'
       AND stop_reason = 'finished'
       AND source LIKE 'cron:%'
       AND evidence LIKE 'automation_runs stopped reporting % as a repeated failure%'
    RETURNING id, source_ref
  )
  SELECT count(*) INTO moved_count FROM moved;

  BEGIN
    INSERT INTO public.automation_runs (job, status, started_at, error, summary)
    VALUES ('queue-closed-unverified-move', 'success', now(), NULL,
            jsonb_build_object('moved', moved_count, 'source', 'migration 137'));
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'moved % row(s); could not record it in automation_runs: %', moved_count, SQLERRM;
  END;
END $$;

--    b. Reopen the ones whose job is still failing right now, as queued work with
--       their attempts preserved — not as a fresh row. The condition is the
--       ledger's own record of a failure in the last 24 hours, so this reopens
--       exactly what is still broken and leaves recovered jobs closed.
UPDATE public.work_queue q
   SET status = 'queued',
       stop_reason = NULL,
       stop_note = NULL,
       evidence = NULL,
       closed_at = NULL,
       updated_at = now()
 WHERE q.status = 'done'
   AND q.stop_reason = 'closed_unverified'
   AND q.source_ref IN (
     SELECT 'cron:' || r.job
       FROM public.automation_runs r
      WHERE r.status = 'failed'
        AND r.started_at >= now() - interval '24 hours'
   );

COMMENT ON TABLE public.work_queue IS
  'One row per piece of work. Bots pull from here with work_queue_claim(); every row that is not queued or claimed carries a written stop_reason and stop_note. finished means a worker checked; closed_unverified means the report stopped and nothing checked (2026-12-24, migration 137).';

-- 4. The board view counts finished by what it means, not by status alone.
--
--    finished_today counted every `done` row, so a row closed on absence of a
--    report inflated the number that reads as progress. It now counts only rows
--    a worker closed as finished, and gains its own counter for the rest.
CREATE OR REPLACE VIEW public.work_queue_board AS
SELECT
  count(*) FILTER (WHERE status = 'claimed' AND command IS NULL)                    AS working,
  count(*) FILTER (WHERE status = 'queued' AND command IS NULL)                     AS ready,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason IN ('needs_ahmed_decision', 'worker_died')) AS waiting_on_ahmed,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason IN ('blocked_station', 'blocked_third_party', 'no_next_action')) AS waiting_on_outside,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'blocked_station')     AS blocked_station,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'no_next_action')      AS not_actionable,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'standing_job')        AS runs_on_its_own,
  -- Only a row a worker closed with a check counts as finished (2026-12-24).
  count(*) FILTER (WHERE status = 'done' AND command IS NULL
                     AND stop_reason = 'finished'
                     AND closed_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')) AS finished_today,
  count(*)                                                                           AS total,
  max(now() - created_at) FILTER (WHERE status = 'waiting')                          AS oldest_wait,
  now()                                                                              AS as_of,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'model_malformed')     AS model_malformed,
  count(*) FILTER (WHERE command IS NOT NULL AND status = 'queued')                  AS jobs_ready,
  count(*) FILTER (WHERE command IS NOT NULL AND status = 'claimed')                 AS jobs_running,
  count(*) FILTER (WHERE command IS NOT NULL AND status = 'failed')                  AS jobs_failed,
  count(*) FILTER (WHERE command IS NOT NULL AND status = 'failed'
                     AND closed_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')) AS jobs_failed_today,
  -- Closed because the report stopped, with nothing checked. Never progress.
  count(*) FILTER (WHERE status = 'done' AND stop_reason = 'closed_unverified'
                     AND closed_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')) AS closed_unverified_today
FROM public.work_queue;

COMMENT ON VIEW public.work_queue_board IS
  'The lanes /admin/queue renders, plus the PC job counters added in 133 and closed_unverified_today added in 137. finished_today counts only rows a worker closed as finished (2026-12-24).';
