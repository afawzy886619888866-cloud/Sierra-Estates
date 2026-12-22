-- ═══════════════════════════════════════════════════════════════════════════
-- 101 — a failure becomes a row a bot can pull, not a row nobody reads.
--
-- WHY (2026-12-22, the owner's second standing instruction from 02:02):
-- "عدت ترجع تاني للبوتات كل واحد عشان يعرف اللي ما تمش ويعملها" — go back to each
-- bot so each one knows what did not work and does it.
--
-- The system could not do that. A failure landed in two places: a row in
-- public.automation_runs (one per attempt, with the error) and at most one row
-- per pipeline per 24 h in public.failed_orchestrations (an attempts counter).
-- Neither is read by a bot. The only readers were the admin health page, a bare
-- count on the dashboard, and the dedupe guard, which reads SUCCESSES. So the
-- job that failed retried on the next clock tick with no idea what went wrong:
-- blind retry, and a green light either way.
--
-- Measured on 2026-12-22 before writing this: 60 failed rows in the 7-day
-- ledger, 12 DLQ rows in total, 21 of ingest-tiers' 34 runs failed with ZERO
-- DLQ rows. The dead letter queue is a rounding error, not a queue.
--
-- What this adds: the queue that already exists (098) now carries failures.
-- ONE row per pipeline, updated in place with an attempt counter, so a job that
-- fails every slot for an hour is one row saying "tried 12 times", not twelve
-- rows — the same shape failed_orchestrations already uses, for the same
-- reason. The row carries the job, the error, and the ONE line a bot or the
-- owner would need to act on it: a symptom is not an instruction.
--
-- Two open states, and the difference is the point:
--   queued   a bot can act on it (code, data, a bad query, a missing column)
--   waiting  no bot can act: the station, the origin or the router is the
--            blocker, and the row says so with blocked_station and a sentence
--
-- A later success closes the row with the success run as its evidence
-- (work_queue_resolve_failure). A pipeline that fails again after that reopens
-- the same row and keeps counting — (source, source_ref) is unique on this
-- table, so there is exactly one row per pipeline for its whole life, and the
-- attempt counter is its history. Nothing is deleted, ever.
-- ═══════════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────────────────────────────
-- A failure needs its own counter.
--
-- work_queue.attempts already exists and work_queue_claim() increments it, so
-- on a failure row it would count claims and failures together: a bot that
-- claims a failure and gives up would read as two failures. `failure_count`
-- counts failures only, which is the number the owner reads ("tried 12 times").
-- Additive; every existing row starts at 0 and no row is touched.
-- ───────────────────────────────────────────────────────────────────────────
ALTER TABLE public.work_queue
  ADD COLUMN IF NOT EXISTS failure_count int NOT NULL DEFAULT 0;

-- ───────────────────────────────────────────────────────────────────────────
-- Put a failing job on the queue.
--
-- p_status 'queued'  → a bot can pick it up (no stop reason allowed)
-- p_status 'waiting' → needs a stop reason; blocked_station is the one the
--                      caller uses, because the failures that get here are the
--                      ones where the runner, not the code, is the problem.
--
-- A row a bot has already claimed is never re-queued or re-classified here:
-- the attempt count and the latest error still update, because the bot holding
-- it needs to know it failed again, but the claim survives so two workers can
-- never end up on the same failure.
-- ───────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.work_queue_fail(
  p_job         text,
  p_error       text,
  p_next_action text DEFAULT NULL,
  p_status      text DEFAULT 'queued',
  p_stop_reason text DEFAULT NULL,
  p_lane        text DEFAULT 'automation',
  p_priority    int  DEFAULT 50
)
RETURNS public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pipeline text := 'cron:' || btrim(p_job);
  v_status   text := COALESCE(NULLIF(btrim(p_status), ''), 'queued');
  v_row      public.work_queue;
BEGIN
  IF p_job IS NULL OR length(btrim(p_job)) = 0 THEN
    RAISE EXCEPTION 'work_queue_fail: a failure needs the job it belongs to';
  END IF;
  IF p_error IS NULL OR length(btrim(p_error)) = 0 THEN
    RAISE EXCEPTION 'work_queue_fail: % failed with no error text — a row with no reason is the thing this queue exists to end', p_job;
  END IF;
  IF v_status NOT IN ('queued', 'waiting') THEN
    RAISE EXCEPTION 'work_queue_fail: status must be queued or waiting (got %)', v_status;
  END IF;
  IF v_status = 'waiting' AND (
       p_stop_reason IS NULL
       OR p_stop_reason NOT IN ('needs_ahmed_decision', 'blocked_station', 'blocked_third_party', 'no_next_action', 'worker_died', 'standing_job')
     ) THEN
    RAISE EXCEPTION 'work_queue_fail: a waiting failure needs a stop reason (got %)', COALESCE(p_stop_reason, 'null');
  END IF;

  -- The row for this pipeline, open or closed: (source, source_ref) is unique.
  SELECT * INTO v_row
    FROM public.work_queue
   WHERE source = 'automation_runs'
     AND source_ref = v_pipeline
   FOR UPDATE;

  IF FOUND THEN
    -- Every CASE below reads the OLD row. A claimed row keeps its claim and its
    -- classification while its evidence updates; a done row reopens as a fresh
    -- failure on the same row, with the counter continuing.
    UPDATE public.work_queue
       SET failure_count = failure_count + 1,
           detail       = left(p_error, 2000),
           title        = btrim(p_job),
           next_action  = CASE WHEN status = 'claimed' THEN next_action
                               ELSE COALESCE(NULLIF(btrim(p_next_action), ''), next_action) END,
           status       = CASE WHEN status = 'claimed' THEN 'claimed' ELSE v_status END,
           stop_reason  = CASE WHEN status = 'claimed' THEN stop_reason
                               WHEN v_status = 'waiting' THEN p_stop_reason
                               ELSE NULL END,
           stop_note    = CASE WHEN status = 'claimed' THEN stop_note
                               WHEN v_status = 'waiting' THEN left(p_error, 500)
                               ELSE NULL END,
           waiting_on   = CASE WHEN status = 'claimed' THEN waiting_on
                               WHEN v_status = 'waiting' THEN 'station'
                               ELSE NULL END,
           evidence     = CASE WHEN status = 'claimed' THEN evidence ELSE NULL END,
           closed_at    = CASE WHEN status = 'claimed' THEN closed_at ELSE NULL END,
           updated_at   = now()
     WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  INSERT INTO public.work_queue (
    source, source_ref, title, detail, lane, next_action, priority,
    status, stop_reason, stop_note, waiting_on, failure_count
  ) VALUES (
    'automation_runs', v_pipeline, btrim(p_job), left(p_error, 2000),
    COALESCE(NULLIF(btrim(p_lane), ''), 'automation'),
    NULLIF(btrim(p_next_action), ''), COALESCE(p_priority, 50),
    v_status,
    CASE WHEN v_status = 'waiting' THEN p_stop_reason END,
    CASE WHEN v_status = 'waiting' THEN left(p_error, 500) END,
    CASE WHEN v_status = 'waiting' THEN 'station' END,
    1
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION public.work_queue_fail(text, text, text, text, text, text, int) IS
  'Put a failing job on the queue: one row per pipeline, attempt counter, the error, and the one line to act on. Queued when a bot can fix it, waiting+blocked_station when the station is the blocker.';

-- ───────────────────────────────────────────────────────────────────────────
-- A fresh success closes the open failure row and says which run closed it.
--
-- Its own function rather than work_queue_close() because the resolver is not
-- the claimer: it holds no claim token, and the symptom is gone whether or not
-- a bot was working on it. If a bot had claimed it, the note records that, so
-- the row still explains itself to the worker whose item vanished.
-- ───────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.work_queue_resolve_failure(
  p_job      text,
  p_evidence text DEFAULT NULL
)
RETURNS public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pipeline text := 'cron:' || btrim(p_job);
  v_row      public.work_queue;
  v_note     text;
BEGIN
  SELECT * INTO v_row
    FROM public.work_queue
   WHERE source = 'automation_runs'
     AND source_ref = v_pipeline
     AND status IN ('queued', 'claimed', 'waiting')
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_note := CASE WHEN v_row.failure_count > 1
                 THEN 'resolved after ' || v_row.failure_count || ' failures by a success run'
                 ELSE 'resolved by a success run' END;
  IF p_evidence IS NOT NULL AND length(btrim(p_evidence)) > 0 THEN
    v_note := v_note || ': ' || left(btrim(p_evidence), 200);
  END IF;
  IF v_row.claimed_by IS NOT NULL THEN
    v_note := v_note || ' (was claimed by ' || v_row.claimed_by || ')';
  END IF;

  UPDATE public.work_queue
     SET status = 'done',
         stop_reason = 'finished',
         stop_note = v_note,
         evidence = COALESCE(NULLIF(btrim(p_evidence), ''), 'success run'),
         waiting_on = NULL,
         claimed_by = NULL, claim_token = NULL, claimed_at = NULL,
         lease_expires_at = NULL,
         updated_at = now(),
         closed_at = now()
   WHERE id = v_row.id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION public.work_queue_resolve_failure(text, text) IS
  'A success closes the open failure row for that pipeline, with the success run id as evidence. Returns NULL when there was nothing open.';
