-- 133 — the queue learns to carry a job: a command in, a result out.
--
-- WHY (2026-12-23). He asked for PowerShell on the admin page so work could be
-- done on his Windows PC while he is away. A public page that runs a shell on
-- his machine is not a barrier between the internet and that machine, so the
-- shape is the opposite: his PC polls, takes an allowlisted command from the
-- queue, runs it, and writes back what happened. Nothing listens on his PC and
-- nothing reaches in.
--
-- The queue is the one the bots already pull from (public.work_queue, 098). It
-- could not carry a job: no command, no payload, no exit code, no output. So
-- this migration extends it instead of starting a second queue — one table, one
-- lease, one stop reason, and now one honest result per job.
--
-- What changes, and nothing else:
--   1. work_queue gains the job columns: command (an allowlist key, never a
--      shell line), command_args, requested_by (who queued it), finished_at,
--      exit_code, stdout, stderr, output_truncated, duration_ms.
--   2. A job that ran and failed gets its own status ('failed') and its own
--      stop reason ('job_failed'). It is not "done" (nothing was achieved) and
--      it is not "waiting on a person" (nobody has to decide anything) — so it
--      must not borrow either word.
--   3. work_queue_claim() now skips job rows, so a bot that pulls ordinary work
--      never picks up a command it was never allowed to run.
--   4. pc_job_claim() and pc_job_finish(): the PC's claim (lease + token, same
--      guarantee as every other claim) and its result, truncated and stamped.
--   5. pc_runner_state: one row, one switch. Turning it off stops the PC taking
--      new work with an UPDATE, no deploy.
--
-- Additive only: new columns (nullable), new status/reason values, new
-- functions, one new table. Nothing dropped, no existing row touched.

-- ── 1. The job columns ──────────────────────────────────────────────────────
ALTER TABLE public.work_queue
  ADD COLUMN IF NOT EXISTS command           text,
  ADD COLUMN IF NOT EXISTS command_args      jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS requested_by      text,
  ADD COLUMN IF NOT EXISTS finished_at       timestamptz,
  ADD COLUMN IF NOT EXISTS exit_code         int,
  ADD COLUMN IF NOT EXISTS stdout            text,
  ADD COLUMN IF NOT EXISTS stderr            text,
  ADD COLUMN IF NOT EXISTS output_truncated  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS duration_ms       int;

COMMENT ON COLUMN public.work_queue.command IS
  'Allowlist key of the command this row asks the PC to run (never a shell line). NULL means an ordinary work item, not a job. The PC resolves the key against its own copy of the allowlist and refuses anything it does not hold.';
COMMENT ON COLUMN public.work_queue.requested_by IS
  'Who queued the job: the admin session email, or a worker name. A job without a person behind it is a bug.';
COMMENT ON COLUMN public.work_queue.output_truncated IS
  'True when stdout or stderr was cut at the 20,000-character cap. Says so instead of pretending the output ended.';

-- The claim reads exactly this shape: queued jobs, oldest first.
CREATE INDEX IF NOT EXISTS work_queue_job_pullable_idx
  ON public.work_queue (created_at)
  WHERE status = 'queued' AND command IS NOT NULL;

-- The console lists its own jobs newest first.
CREATE INDEX IF NOT EXISTS work_queue_console_idx
  ON public.work_queue (created_at DESC)
  WHERE source = 'pc-console';

-- ── 2. A failed job is its own state ────────────────────────────────────────
ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_status_known;
ALTER TABLE public.work_queue
  ADD CONSTRAINT work_queue_status_known CHECK (
    status IN ('queued', 'claimed', 'waiting', 'done', 'failed')
  );

ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_reason_known;
ALTER TABLE public.work_queue
  ADD CONSTRAINT work_queue_reason_known CHECK (
    stop_reason IS NULL OR stop_reason IN (
      'needs_ahmed_decision',
      'blocked_station',
      'blocked_third_party',
      'no_next_action',
      'worker_died',
      'standing_job',
      'model_malformed',
      'job_failed',
      'finished'
    )
  );

ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_stop_needs_a_reason;
ALTER TABLE public.work_queue
  ADD CONSTRAINT work_queue_stop_needs_a_reason CHECK (
    (status IN ('queued', 'claimed') AND stop_reason IS NULL AND stop_note IS NULL)
    OR
    (status = 'waiting'
      AND stop_reason IN ('needs_ahmed_decision', 'blocked_station', 'blocked_third_party', 'no_next_action', 'worker_died', 'standing_job', 'model_malformed')
      AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
    OR
    (status = 'failed'
      AND stop_reason = 'job_failed'
      AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
    OR
    (status = 'done'
      AND stop_reason = 'finished'
      AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
  );

COMMENT ON COLUMN public.work_queue.stop_reason IS
  'needs_ahmed_decision | blocked_station | blocked_third_party | no_next_action | worker_died | standing_job | model_malformed | job_failed | finished. job_failed is a PC job that ran and came back non-zero (or was refused, timed out or killed): its own state, never dressed up as done.';

-- ── 3. Bots keep pulling work; they never pull a command ────────────────────
-- Same signature, one added condition. A row with a command is a job for the
-- owner's PC, not a work item for a bot: handing it to a bot would either run
-- nothing or run it somewhere it was never allowed to run.
CREATE OR REPLACE FUNCTION public.work_queue_claim(
  p_worker        text,
  p_limit         int DEFAULT 1,
  p_lease_minutes int DEFAULT 45,
  p_lanes         text[] DEFAULT NULL
)
RETURNS SETOF public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_worker IS NULL OR length(btrim(p_worker)) = 0 THEN
    RAISE EXCEPTION 'work_queue_claim: a worker name is required';
  END IF;

  RETURN QUERY
  WITH picked AS (
    SELECT q.id
      FROM public.work_queue q
     WHERE q.status = 'queued'
       AND q.command IS NULL
       AND (p_lanes IS NULL OR q.lane = ANY (p_lanes))
     ORDER BY q.priority DESC, q.created_at ASC
     FOR UPDATE SKIP LOCKED
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 1), 20))
  )
  UPDATE public.work_queue w
     SET status           = 'claimed',
         claimed_by       = btrim(p_worker),
         claim_token      = gen_random_uuid(),
         claimed_at       = now(),
         lease_expires_at = now() + make_interval(mins => GREATEST(5, LEAST(COALESCE(p_lease_minutes, 45), 240))),
         attempts         = w.attempts + 1,
         updated_at       = now()
    FROM picked p
   WHERE w.id = p.id
  RETURNING w.*;
END;
$$;

COMMENT ON FUNCTION public.work_queue_claim(text, int, int, text[]) IS
  'Atomically claim up to p_limit queued work items for p_worker with a lease. Skips rows carrying a command (those belong to the PC job runner). FOR UPDATE SKIP LOCKED, so two workers never take the same row.';

-- ── 4. The PC's claim ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.pc_job_claim(
  p_worker        text DEFAULT 'pc-job-runner',
  p_lease_minutes int  DEFAULT 10
)
RETURNS SETOF public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enabled boolean;
BEGIN
  -- The switch is read here, not only in the route, so a hand-written caller
  -- cannot take work while the owner has stopped the runner.
  SELECT enabled INTO v_enabled FROM public.pc_runner_state WHERE id = 1;
  IF v_enabled IS DISTINCT FROM true THEN
    RETURN;
  END IF;

  IF p_worker IS NULL OR length(btrim(p_worker)) = 0 THEN
    RAISE EXCEPTION 'pc_job_claim: a worker name is required';
  END IF;

  RETURN QUERY
  WITH picked AS (
    SELECT q.id
      FROM public.work_queue q
     WHERE q.status = 'queued'
       AND q.command IS NOT NULL
     ORDER BY q.created_at ASC
     FOR UPDATE SKIP LOCKED
     LIMIT 1
  )
  UPDATE public.work_queue w
     SET status           = 'claimed',
         claimed_by       = btrim(p_worker),
         claim_token      = gen_random_uuid(),
         claimed_at       = now(),
         lease_expires_at = now() + make_interval(mins => GREATEST(2, LEAST(COALESCE(p_lease_minutes, 10), 60))),
         attempts         = w.attempts + 1,
         updated_at       = now()
    FROM picked p
   WHERE w.id = p.id
  RETURNING w.*;
END;
$$;

COMMENT ON FUNCTION public.pc_job_claim(text, int) IS
  'Claim the oldest queued PC job (a row with a command) for one worker, with a lease and a token. Returns nothing when pc_runner_state.enabled is false.';

-- ── 5. The PC's result: exit code, output, and why it failed ────────────────
CREATE OR REPLACE FUNCTION public.pc_job_finish(
  p_id          uuid,
  p_token       uuid,
  p_exit_code   int,
  p_stdout      text DEFAULT NULL,
  p_stderr      text DEFAULT NULL,
  p_duration_ms int  DEFAULT NULL,
  p_error       text DEFAULT NULL
)
RETURNS public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row     public.work_queue;
  v_out     text;
  v_err     text;
  v_cut     boolean;
  v_note    text;
  v_first   text;
BEGIN
  SELECT * INTO v_row FROM public.work_queue WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pc_job_finish: no job %', p_id;
  END IF;
  IF v_row.claim_token IS DISTINCT FROM p_token THEN
    RAISE EXCEPTION 'pc_job_finish: claim token does not match job % (the claim was released or belongs to another worker)', p_id;
  END IF;
  IF v_row.status <> 'claimed' THEN
    RAISE EXCEPTION 'pc_job_finish: job % is % , not claimed', p_id, v_row.status;
  END IF;

  -- Truncation is the function's job too, not only the caller's: a result
  -- written by any other path is cut the same way, and the row says it was.
  v_out := left(COALESCE(p_stdout, ''), 20000);
  v_err := left(COALESCE(p_stderr, ''), 20000);
  v_cut := COALESCE(length(p_stdout), 0) > 20000 OR COALESCE(length(p_stderr), 0) > 20000;

  IF p_error IS NOT NULL AND length(btrim(p_error)) > 0 THEN
    v_note := left(btrim(p_error), 500);
  ELSE
    -- The first line of stderr is the sentence a person reads first.
    v_first := btrim(split_part(COALESCE(NULLIF(btrim(p_stderr), ''), NULLIF(btrim(p_stdout), ''), 'no output'), E'\n', 1));
    v_note := format('exit %s: %s', COALESCE(p_exit_code, -1), left(v_first, 300));
  END IF;

  IF p_error IS NULL AND p_exit_code = 0 THEN
    UPDATE public.work_queue
       SET status = 'done',
           stop_reason = 'finished',
           stop_note = format('ran in %s ms, exit 0', COALESCE(p_duration_ms, 0)),
           evidence = format('%s · exit 0 · %s ms · %s', COALESCE(command, 'job'), COALESCE(p_duration_ms, 0), COALESCE(claimed_by, 'pc')),
           waiting_on = NULL,
           exit_code = 0,
           stdout = v_out,
           stderr = v_err,
           output_truncated = v_cut,
           duration_ms = p_duration_ms,
           finished_at = now(),
           closed_at = now(),
           claimed_by = NULL, claim_token = NULL, claimed_at = NULL,
           lease_expires_at = NULL, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  UPDATE public.work_queue
     SET status = 'failed',
         stop_reason = 'job_failed',
         stop_note = v_note,
         waiting_on = NULL,
         exit_code = p_exit_code,
         stdout = v_out,
         stderr = v_err,
         output_truncated = v_cut,
         duration_ms = p_duration_ms,
         finished_at = now(),
         closed_at = now(),
         claimed_by = NULL, claim_token = NULL, claimed_at = NULL,
         lease_expires_at = NULL, updated_at = now()
   WHERE id = p_id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION public.pc_job_finish(uuid, uuid, int, text, text, int, text) IS
  'Close a claimed PC job with its exit code and output (cut at 20,000 characters each, flagged). Exit 0 is done; anything else — including a refusal, a timeout or a kill, passed in p_error — is failed with the reason written.';

-- ── 6. The switch: one row, one place ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pc_runner_state (
  id            int PRIMARY KEY DEFAULT 1,
  enabled       boolean NOT NULL DEFAULT true,
  note          text,
  updated_by    text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  last_host     text,
  last_version  text,

  CONSTRAINT pc_runner_state_one_row CHECK (id = 1)
);

INSERT INTO public.pc_runner_state (id, enabled, note, updated_by)
VALUES (
  1,
  true,
  'On. Set enabled = false to stop the PC taking new work; the runner keeps polling and reports "paused". The PC also stops on its own if scripts/local/PC-RUNNER-STOP.flag exists.',
  'migration 133'
)
ON CONFLICT (id) DO NOTHING;

COMMENT ON TABLE public.pc_runner_state IS
  'The PC job runner''s one switch and its last contact. enabled = false is the kill switch and needs no deploy; last_seen_at is how the admin console knows the PC is actually polling.';

ALTER TABLE public.pc_runner_state ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'pc_runner_state' AND policyname = 'pc_runner_state_staff_read'
  ) THEN
    CREATE POLICY pc_runner_state_staff_read ON public.pc_runner_state
      FOR SELECT TO authenticated USING (true);
  END IF;
END $$;

GRANT SELECT ON public.pc_runner_state TO authenticated;

REVOKE ALL ON FUNCTION public.pc_job_claim(text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pc_job_finish(uuid, uuid, int, text, text, int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pc_job_claim(text, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.pc_job_finish(uuid, uuid, int, text, text, int, text) TO service_role;

-- ── 7. The board counts jobs without pretending they are work items ─────────
CREATE OR REPLACE VIEW public.work_queue_board AS
SELECT
  -- The work-item lanes exclude jobs: a queued command is not "ready for a bot"
  -- and a running command is not a bot working. Jobs get their own counters at
  -- the end of this view, so neither number lies about the other.
  count(*) FILTER (WHERE status = 'claimed' AND command IS NULL)                    AS working,
  count(*) FILTER (WHERE status = 'queued' AND command IS NULL)                     AS ready,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason IN ('needs_ahmed_decision', 'worker_died')) AS waiting_on_ahmed,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason IN ('blocked_station', 'blocked_third_party', 'no_next_action')) AS waiting_on_outside,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'blocked_station')     AS blocked_station,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'no_next_action')      AS not_actionable,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'standing_job')        AS runs_on_its_own,
  count(*) FILTER (WHERE status = 'done' AND command IS NULL
                     AND closed_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')) AS finished_today,
  count(*)                                                                           AS total,
  max(now() - created_at) FILTER (WHERE status = 'waiting')                          AS oldest_wait,
  now()                                                                              AS as_of,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'model_malformed')     AS model_malformed,
  count(*) FILTER (WHERE command IS NOT NULL AND status = 'queued')                  AS jobs_ready,
  count(*) FILTER (WHERE command IS NOT NULL AND status = 'claimed')                 AS jobs_running,
  count(*) FILTER (WHERE command IS NOT NULL AND status = 'failed')                  AS jobs_failed,
  count(*) FILTER (WHERE command IS NOT NULL AND status = 'failed'
                     AND closed_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')) AS jobs_failed_today
FROM public.work_queue;

COMMENT ON VIEW public.work_queue_board IS
  'The lanes /admin/queue renders, plus the PC job counters added in 133 (jobs_ready, jobs_running, jobs_failed, jobs_failed_today). One query, no report.';
