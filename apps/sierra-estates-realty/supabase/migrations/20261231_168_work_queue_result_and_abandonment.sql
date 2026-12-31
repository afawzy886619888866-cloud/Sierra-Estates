-- ═══════════════════════════════════════════════════════════════════════════
-- 167 — the queue learns what a result is, and counts the claims that die.
--
-- WHY (2026-12-31). The queue reconciles (92 rows, 92 sources, zero difference)
-- and nothing pulls from it. Two things had to be true before a pull could be
-- trusted, and neither was:
--
--   1. "Done" meant "the worker said it was done". evidence was a string the
--      worker wrote about itself, so the review loop could only ask whether the
--      bot claimed success — never whether what came back was what was asked
--      for. There was no field anywhere saying what a correct result IS.
--
--   2. A claim that expired was requeued and, after three tries, stopped as
--      worker_died. That is the right outcome, but nobody counted it: the sweep
--      returned two integers to one HTTP response and forgot them. An
--      abandonment — a worker that took an item and never reported — left no
--      record at all, which is exactly the failure that started this queue.
--
-- So this migration adds one definition and one ledger, and nothing else:
--
--   · expected_result / result_met / result_checked_at / result_checked_by:
--     an item says what a correct result looks like, and a stop records the
--     judgement rather than the claim.
--   · heartbeat_at: a lease says when it ends; this says when the holder last
--     proved it was alive, which is what tells a slow worker from a dead one.
--   · failed_after_retries: the fourth legitimate stop. A worker that reported
--     a failure is not a worker that died, and the queue used to conflate them
--     by waiting for the lease to expire and calling it worker_died.
--   · work_queue_stop(): one stop path that checks the token, checks the reason
--     against a fixed list, and refuses "finished" without a judged result.
--   · work_queue_abandonments: one row per claim that expired without a report,
--     written by the sweep that already runs every 15 minutes.
--
-- WHAT IS NOT HERE. No new queue, no second claim, no scheduler. work_queue_claim
-- (SKIP LOCKED, lease, token) and work_queue_heartbeat already exist and are
-- used unchanged; work_queue_close is left exactly as it is, because the ingest
-- and the console call it and changing its shape would break them.
--
-- Applied by .github/workflows/deploy-supabase.yml, never by hand. Additive and
-- idempotent: new columns, redefined constraints, redefined functions, one new
-- table. No row is rewritten and nothing is deleted.
-- ═══════════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────────────────────────────
-- 1. What a correct result is, and who judged it.
-- ───────────────────────────────────────────────────────────────────────────

ALTER TABLE public.work_queue ADD COLUMN IF NOT EXISTS expected_result TEXT;

ALTER TABLE public.work_queue ADD COLUMN IF NOT EXISTS result_met BOOLEAN;

ALTER TABLE public.work_queue ADD COLUMN IF NOT EXISTS result_checked_at TIMESTAMPTZ;

ALTER TABLE public.work_queue ADD COLUMN IF NOT EXISTS result_checked_by TEXT;

-- When the holder last proved it was alive. lease_expires_at says when the
-- claim ends; this says whether the thing holding it is still there.
ALTER TABLE public.work_queue ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ;

COMMENT ON COLUMN public.work_queue.expected_result IS
  'One line saying what a correct result looks like, written before the work is judged. A worker may supply it at claim time; work_queue_stop refuses to finish an item that has none (migration 167).';

COMMENT ON COLUMN public.work_queue.result_met IS
  'Whether the result the worker produced matched expected_result. Written with the stop, by the holder of the claim. NULL means nobody judged it — which is a different fact from "it failed".';

COMMENT ON COLUMN public.work_queue.result_checked_by IS
  'The worker that judged the result (the claim holder), so a review can ask who decided it was right.';

-- Both constraints below were redefined against PRODUCTION, not against the
-- files, because the files and production disagree (checked 2026-12-31):
--
--   live work_queue_status_known         : queued, claimed, waiting, done, failed
--   live work_queue_stop_needs_a_reason  : (queued|claimed with no reason and no
--                                          note) OR (waiting with a reason and a
--                                          note) OR (done with finished /
--                                          closed_unverified / merged and a note)
--   live work_queue_reason_known         : the 098 list plus needs_a_person,
--                                          model_malformed, recovery_unverified,
--                                          merged and job_failed
--
-- Two consequences, both deliberate:
--
--   · 'merged' and 'recovery_unverified' are kept. They are in production, and
--     migration 143's file (which claims it was never applied) does not list
--     'merged' at all — the file is not the source of truth here.
--   · NO status='failed' branch is added. 133's file has one, but production's
--     constraint has none, so a failed row is unwritable today. Adding the branch
--     would not fix a bug, it would invent a state production has never had, on a
--     table the PC job runner writes to. 'job_failed' stays in
--     work_queue_reason_known (133 put it there, and no row can carry it while
--     the other constraint has no failed branch), and nothing here makes that
--     state writable. That contradiction is someone else's change, with its own
--     evidence.
--
-- So the only thing these two constraints gain is failed_after_retries, in the
-- waiting branch. A constraint is not a place to tidy a vocabulary.
--
-- Both are added NOT VALID, the same choice migration 143 made for its dismissal
-- rule and for the same reason: the 123 rows already in the table were written
-- under a constraint this file cannot see, and a deploy that fails on one legacy
-- row helps nobody. NOT VALID applies the rule to every write from now on and
-- leaves the rows that are already there visible rather than rewriting or
-- deleting them. A later migration can validate them once someone has looked.
--
-- ───────────────────────────────────────────────────────────────────────────
-- 2. The fourth legitimate stop.
--
-- The three that existed covered "waiting on his decision", "waiting on
-- something we run", "waiting on a third party" and "nobody wrote a step". A
-- worker that tried and failed had no way to say so: it requeued, the lease
-- expired, and the queue recorded a death it did not have. This is the reason
-- it should have had.
-- ───────────────────────────────────────────────────────────────────────────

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
    'job_failed',
    'failed_after_retries',
    'finished',
    'closed_unverified'
  )
) NOT VALID;

ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_stop_needs_a_reason;
ALTER TABLE public.work_queue ADD CONSTRAINT work_queue_stop_needs_a_reason CHECK (
  (status IN ('queued', 'claimed') AND stop_reason IS NULL AND stop_note IS NULL)
  OR
  (status = 'waiting'
    AND stop_reason IN (
      'needs_ahmed_decision', 'needs_a_person', 'blocked_station', 'blocked_third_party',
      'no_next_action', 'worker_died', 'standing_job', 'model_malformed',
      'recovery_unverified', 'failed_after_retries'
    )
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
  OR
  (status = 'done'
    AND stop_reason IN ('finished', 'closed_unverified', 'merged')
    AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
) NOT VALID;

-- ───────────────────────────────────────────────────────────────────────────
-- 3. The worker's stop vocabulary, as one list.
--
-- Everything a worker may stop with, in one immutable function, so the
-- constraint, the stop function and the error message cannot drift from each
-- other. Two reasons are deliberately NOT here: worker_died is written by the
-- sweep when a lease expires, and closed_unverified by a person dismissing a
-- row. A worker may not write either — a worker cannot declare itself dead, and
-- it cannot dismiss work.
-- ───────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.work_queue_stop_reasons()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    'finished',
    'needs_ahmed_decision',
    'needs_a_person',
    'blocked_station',
    'blocked_third_party',
    'no_next_action',
    'standing_job',
    'model_malformed',
    'recovery_unverified',
    'failed_after_retries'
  ]::text[];
$$;

COMMENT ON FUNCTION public.work_queue_stop_reasons() IS
  'The fixed list a worker may stop an item with (migration 167). worker_died and closed_unverified are deliberately absent: the sweep writes the first, a person writes the second.';

-- ───────────────────────────────────────────────────────────────────────────
-- 4. A heartbeat that leaves a mark.
--
-- Same signature, same refusal, one extra fact: when. Without it a slow worker
-- and a dead worker look identical from outside, because both are "claimed and
-- inside the lease".
-- ───────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.work_queue_heartbeat(
  p_id            uuid,
  p_token         uuid,
  p_lease_minutes int DEFAULT 45
)
RETURNS public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.work_queue;
BEGIN
  UPDATE public.work_queue
     SET lease_expires_at = now() + make_interval(mins => GREATEST(5, LEAST(COALESCE(p_lease_minutes, 45), 240))),
         heartbeat_at     = now(),
         updated_at       = now()
   WHERE id = p_id AND claim_token = p_token AND status = 'claimed'
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'work_queue_heartbeat: no live claim on item % for that token', p_id;
  END IF;
  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION public.work_queue_heartbeat(uuid, uuid, int) IS
  'Extend a live claim and record when the holder last proved it was alive (heartbeat_at, migration 167). Refuses a token that no longer holds the claim.';

-- ───────────────────────────────────────────────────────────────────────────
-- 5. The ledger of claims that died.
--
-- A claim that expires is an abandonment: the worker took the item and never
-- reported. Until now the sweep counted them into a variable and returned it in
-- one HTTP response, so the number existed for fifteen minutes and then it did
-- not. This is the durable record, and it is what makes "counted as an
-- abandonment" a fact rather than an intention.
-- ───────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.work_queue_abandonments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_queue_id   uuid NOT NULL,
  worker          text,
  claimed_at      timestamptz,
  lease_expires_at timestamptz,
  heartbeat_at    timestamptz,
  attempts        int NOT NULL DEFAULT 0,
  abandoned_at    timestamptz NOT NULL DEFAULT now(),
  reason          text NOT NULL DEFAULT 'lease_expired',
  detail          text,

  CONSTRAINT work_queue_abandonment_reason_known CHECK (reason IN ('lease_expired'))
);

CREATE INDEX IF NOT EXISTS work_queue_abandonments_recent_idx
  ON public.work_queue_abandonments (abandoned_at DESC);

COMMENT ON TABLE public.work_queue_abandonments IS
  'One row per claim that expired without a report (migration 167). Append-only: an abandonment is a fact about what happened, so nothing edits or deletes it. Written by work_queue_release_expired, which already runs every 15 minutes.';

ALTER TABLE public.work_queue_abandonments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_queue_abandonments FROM anon;
REVOKE ALL ON public.work_queue_abandonments FROM authenticated;
GRANT ALL ON public.work_queue_abandonments TO service_role;

DROP POLICY IF EXISTS work_queue_abandonments_service_all ON public.work_queue_abandonments;
CREATE POLICY work_queue_abandonments_service_all
  ON public.work_queue_abandonments
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ───────────────────────────────────────────────────────────────────────────
-- 6. The sweep now writes down what it releases.
--
-- Same name, same signature, same return shape as migration 098, so the
-- 15-minute pump picks this up with no route change and no deploy ordering: the
-- moment this migration is applied, every abandoned claim leaves a row. The
-- behaviour it already had is unchanged — a claim under the ceiling goes back
-- to the queue, a claim over it stops as worker_died with a sentence.
-- ───────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.work_queue_release_expired(
  p_max_attempts int DEFAULT 3
)
RETURNS TABLE (released int, stopped int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_released int := 0;
  v_stopped  int := 0;
BEGIN
  WITH expired AS (
    SELECT id, claimed_by, claimed_at, lease_expires_at, heartbeat_at, attempts
      FROM public.work_queue
     WHERE status = 'claimed'
       AND lease_expires_at < now()
     FOR UPDATE SKIP LOCKED
  ), logged AS (
    -- Every expired claim is an abandonment, whether it comes back or stops.
    INSERT INTO public.work_queue_abandonments
      (work_queue_id, worker, claimed_at, lease_expires_at, heartbeat_at, attempts, detail)
    SELECT e.id, e.claimed_by, e.claimed_at, e.lease_expires_at, e.heartbeat_at, e.attempts,
           format('claim %s of %s expired without a report', e.attempts, GREATEST(1, p_max_attempts))
      FROM expired e
    RETURNING 1
  ), back AS (
    UPDATE public.work_queue w
       SET status = 'queued',
           claimed_by = NULL,
           claim_token = NULL,
           claimed_at = NULL,
           lease_expires_at = NULL,
           heartbeat_at = NULL,
           updated_at = now()
      FROM expired e
     WHERE w.id = e.id
       AND e.attempts < GREATEST(1, p_max_attempts)
    RETURNING w.id
  ), dead AS (
    UPDATE public.work_queue w
       SET status = 'waiting',
           stop_reason = 'worker_died',
           stop_note = format('%s claim(s) died on this item without a report (last worker: %s). It needs a person to decide how to approach it.',
                              e.attempts, COALESCE(e.claimed_by, 'unknown')),
           waiting_on = 'Ahmed',
           claimed_by = NULL,
           claim_token = NULL,
           claimed_at = NULL,
           lease_expires_at = NULL,
           heartbeat_at = NULL,
           updated_at = now()
      FROM expired e
     WHERE w.id = e.id
       AND e.attempts >= GREATEST(1, p_max_attempts)
    RETURNING w.id
  )
  SELECT (SELECT count(*) FROM back), (SELECT count(*) FROM dead)
    INTO v_released, v_stopped;

  RETURN QUERY SELECT v_released, v_stopped;
END;
$$;

COMMENT ON FUNCTION public.work_queue_release_expired(int) IS
  'Returns expired claims to the queue and stops an item whose claims keep dying as worker_died. Since migration 167 every expired claim also writes one row to work_queue_abandonments, so an abandonment is counted rather than reported once and forgotten.';

-- ───────────────────────────────────────────────────────────────────────────
-- 7. One stop path, with the reason checked and the result judged.
--
-- Why a new function and not work_queue_close: close is called by the ingest
-- and the console with a different contract (outcome done/waiting/requeue, no
-- expected result, no reason list), and replacing its signature would break
-- both. This is the same shape with the two things a worker needs and neither
-- of those callers does: a fixed vocabulary, and a result that was judged
-- rather than asserted.
--
-- It refuses, in this order: no row, a token that is not the holder, a row that
-- is not claimed, a reason outside the list, "finished" with no evidence, and
-- "finished" with no expected result or with result_met not true. Every refusal
-- names what is wrong, because the R46 lesson is that a green which closed
-- nothing is worse than a red.
-- ───────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.work_queue_stop(
  p_id              uuid,
  p_token           uuid,
  p_reason          text,
  p_note            text DEFAULT NULL,
  p_evidence        text DEFAULT NULL,
  p_result_met      boolean DEFAULT NULL,
  p_expected_result text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row      public.work_queue;
  v_reason   text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_note     text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_evidence text := NULLIF(btrim(COALESCE(p_evidence, '')), '');
  v_expected text := NULLIF(btrim(COALESCE(p_expected_result, '')), '');
  v_reasons  text[] := public.work_queue_stop_reasons();
  v_status   text;
BEGIN
  SELECT * INTO v_row FROM public.work_queue WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'work_queue_stop: no item %', p_id;
  END IF;
  IF v_row.claim_token IS DISTINCT FROM p_token THEN
    RAISE EXCEPTION 'work_queue_stop: claim token does not match item % (the claim expired, was released, or belongs to another worker)', p_id;
  END IF;
  IF v_row.status <> 'claimed' THEN
    RAISE EXCEPTION 'work_queue_stop: item % is % and not claimed; only the holder of a live claim writes a stop', p_id, v_row.status;
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'work_queue_stop: a stop needs a reason. One of: %', array_to_string(v_reasons, ', ');
  END IF;
  IF NOT (v_reason = ANY (v_reasons)) THEN
    RAISE EXCEPTION 'work_queue_stop: "%" is not a stop reason, so this is an abandonment and not a stop. One of: %',
      v_reason, array_to_string(v_reasons, ', ');
  END IF;

  IF v_reason = 'finished' THEN
    IF v_evidence IS NULL THEN
      RAISE EXCEPTION 'work_queue_stop: finished needs evidence — something another person can open (a row, a URL, a file), not a claim';
    END IF;
    IF COALESCE(v_expected, v_row.expected_result) IS NULL THEN
      RAISE EXCEPTION 'work_queue_stop: item % has no expected result, so nobody can say whether what came back is what was asked for. Write one line saying what a correct result looks like, then judge it', p_id;
    END IF;
    IF p_result_met IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'work_queue_stop: finished needs the expected result judged met (result_met=true). A result that was not checked is not a finished item';
    END IF;
  ELSE
    IF v_note IS NULL THEN
      RAISE EXCEPTION 'work_queue_stop: % needs a sentence in p_note — a reason with no words is the silence this queue exists to end', v_reason;
    END IF;
    IF v_reason = 'failed_after_retries' AND v_row.attempts < 2 THEN
      RAISE EXCEPTION 'work_queue_stop: failed_after_retries is for an item that has already been tried more than once (this is attempt %); requeue it instead', v_row.attempts;
    END IF;
  END IF;

  v_status := CASE WHEN v_reason = 'finished' THEN 'done' ELSE 'waiting' END;

  UPDATE public.work_queue w
     SET status            = v_status,
         stop_reason       = v_reason,
         stop_note         = COALESCE(v_note, 'finished'),
         waiting_on        = CASE
                               WHEN v_reason = 'finished' THEN NULL
                               WHEN v_reason IN ('needs_ahmed_decision', 'worker_died') THEN 'Ahmed'
                               WHEN v_reason = 'needs_a_person' THEN 'a person'
                               WHEN v_reason IN ('blocked_station', 'blocked_third_party') THEN 'outside'
                               ELSE NULL
                             END,
         evidence          = CASE WHEN v_reason = 'finished' THEN v_evidence ELSE COALESCE(v_evidence, w.evidence) END,
         expected_result   = COALESCE(v_expected, w.expected_result),
         result_met        = CASE WHEN v_reason = 'finished' THEN true ELSE p_result_met END,
         result_checked_at = now(),
         result_checked_by = v_row.claimed_by,
         claimed_by        = NULL,
         claim_token       = NULL,
         claimed_at        = NULL,
         lease_expires_at  = NULL,
         heartbeat_at      = NULL,
         closed_at         = CASE WHEN v_reason = 'finished' THEN now() ELSE w.closed_at END,
         updated_at        = now()
   WHERE w.id = p_id
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

COMMENT ON FUNCTION public.work_queue_stop(uuid, uuid, text, text, text, boolean, text) IS
  'The worker''s one stop (migration 167): token-checked, reason from work_queue_stop_reasons(), and finished only with evidence and a judged expected result. Leaves work_queue_close untouched for the ingest and the console.';

REVOKE ALL ON FUNCTION public.work_queue_stop_reasons() FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.work_queue_stop(uuid, uuid, text, text, text, boolean, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_queue_stop_reasons() TO service_role;
GRANT EXECUTE ON FUNCTION public.work_queue_stop(uuid, uuid, text, text, text, boolean, text) TO service_role;
