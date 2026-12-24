-- 144 — one job, one row: merge the `cron:`-prefixed rows into their plain twins.
--
-- WHY (2026-12-24). The ledger used to record some jobs under a `cron:`-prefixed
-- name and some under the plain one, and the queue ingest keys its rows on
-- (source, source_ref) with source_ref = the ledger's job name. #1026 stopped the
-- prefix being written, which is right — but stripping it changed the key, so the
-- same job now has two rows: `cron:research-sweep` and `research-sweep`,
-- `cron:stack-health` and `stack-health`, `cron:client-followup` and
-- `client-followup`, `cron:agent-fleet` and `agent-fleet`, `cron:job-liveness` and
-- `job-liveness`.
--
-- Every individual row is honest and the board double-counts: the plain twin is
-- counted in the unverified lane and the prefixed one in the finished lane, for
-- one job. That is the shape that makes a page lie while every row on it is true.
--
-- THE RULE: the plain row is the survivor. It is the one the ingest will keep
-- writing. The prefixed row is closed as `merged`, carrying the plain row's id,
-- and its attempts are carried across rather than lost — a row that was tried 28
-- times should not read as tried zero times afterwards.
--
-- Nothing is deleted. Both rows stay readable; one of them says it was merged.
--
-- NOT APPLIED. DDL on production is Ahmed's call.

-- 1. `merged` is its own reason: a row closed because it was folded into another
--    row is not finished, and it is not a dismissal either.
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
    'merged',
    'finished',
    'closed_unverified'
  )
);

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
    AND stop_reason IN ('finished', 'closed_unverified', 'merged')
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
);

COMMENT ON COLUMN public.work_queue.stop_reason IS
  'Why a row is not being worked on. finished = something checked and the check is on the row. recovery_unverified = the job stopped appearing as a failure and nothing has verified that it recovered. merged = this row was folded into another row for the same job (migration 144); the survivor is named in evidence. closed_unverified = a person dismissed it, and their name is on the row.';

-- 2. Carry the attempts across first, so the survivor inherits the history.
WITH pairs AS (
  SELECT
    p.id            AS prefixed_id,
    t.id            AS plain_id,
    GREATEST(p.attempts, t.attempts) AS attempts,
    CASE
      WHEN p.updated_at > t.updated_at THEN p.evidence
      ELSE t.evidence
    END AS newest_evidence
  FROM public.work_queue p
  JOIN public.work_queue t
    ON t.source = p.source
   AND t.source_ref = substring(p.source_ref FROM 6)
  WHERE p.source_ref LIKE 'cron:%'
    -- A closed_unverified row is a person's dismissal with their name on it, and
    -- migration 143's CHECK re-checks it if it is ever updated, so it is not a
    -- pair member at all: its attempts are not carried and it is not closed.
    AND p.stop_reason IS DISTINCT FROM 'closed_unverified'
)
UPDATE public.work_queue w
   SET attempts   = pairs.attempts,
       evidence   = COALESCE(pairs.newest_evidence, w.evidence),
       updated_at = now()
  FROM pairs
 WHERE w.id = pairs.plain_id
   -- A row the ingest closed as closed_unverified before the dismissal rule
   -- existed cannot be updated at all: migration 143 CHECK is NOT VALID, which
   -- exempts existing rows from validation but re-checks any row that changes.
   -- Those four stay exactly as they are (owner decision); their attempts are
   -- not carried and their prefixed twin is left open rather than merged into
   -- a row that cannot be written.
   AND w.stop_reason IS DISTINCT FROM 'closed_unverified';

-- 3. Close the prefixed twin, naming the survivor and saying why.
WITH pairs AS (
  SELECT p.id AS prefixed_id, t.id AS plain_id, t.source_ref AS plain_ref
  FROM public.work_queue p
  JOIN public.work_queue t
    ON t.source = p.source
   AND t.source_ref = substring(p.source_ref FROM 6)
  WHERE p.source_ref LIKE 'cron:%'
)
UPDATE public.work_queue w
   SET status      = 'done',
       stop_reason = 'merged',
       stop_note   = 'Merged into the row for this job without the cron: prefix, which is the name the ledger writes now '
                     || '(migration 144). This row is kept as a record, not as work: the surviving row is the one to read.',
       evidence    = COALESCE(w.evidence, '') || ' [merged into work_queue row ' || pairs.plain_id || ' on 2026-12-24]',
       closed_at   = COALESCE(w.closed_at, now()),
       updated_at  = now(),
       claimed_by  = NULL,
       claim_token = NULL,
       claimed_at  = NULL,
       lease_expires_at = NULL
  FROM pairs
 WHERE w.id = pairs.prefixed_id
   AND w.stop_reason IS DISTINCT FROM 'closed_unverified';

-- 4. A partial unique index stops the duplication coming back: one live row per
--    (source, job name). A prefixed row may coexist only as a closed record, so
--    the rows step 3 closed do not collide. If some other pair of live duplicates
--    already exists, this does NOT fail the migration: it says so and leaves the
--    index off, because a migration that stops halfway through a merge is worse
--    than an index that arrives a day later.
-- Written as a plain statement, not a DO block (2026-12-24). The applier splits
-- the chain on ';', and a DO block carries semicolons of its own - the same shape
-- that broke migration 137 and stopped every deploy after it. Step 3 above has
-- just closed every prefixed twin, so if this still finds a live duplicate the
-- migration should stop and say so rather than skip the index quietly.
CREATE UNIQUE INDEX IF NOT EXISTS work_queue_one_live_row_per_job
  ON public.work_queue (source, source_ref)
  WHERE status <> 'done';
