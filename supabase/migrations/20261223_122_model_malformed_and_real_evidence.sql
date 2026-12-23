-- 122 — a done row must carry real output, and a malformed answer gets its own
-- stop reason instead of closing or landing on Ahmed.
--
-- WHY (2026-12-23). Row 5c32db59 («إعلانات Property Finder بمستوى المنافسين»)
-- closed done with stop_reason finished, status success, and evidence and
-- outputPayload each a single character. Nothing another person could open. The
-- code that let it through is fixed in queue-executor.ts (decideClose); this
-- migration is the second wall, so a different writer cannot put a stub back.
--
-- NOT VALID on purpose: the rows already in the table include that one, and a
-- validated constraint would refuse to be created on a table that already holds
-- a stub. NOT VALID still applies to every INSERT and UPDATE from now on.

-- ── 1. The stop reason ──────────────────────────────────────────────────────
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
    (status = 'done'
      AND stop_reason = 'finished'
      AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
  );

COMMENT ON COLUMN public.work_queue.stop_reason IS
  'needs_ahmed_decision | blocked_station | blocked_third_party | no_next_action | worker_died | standing_job | model_malformed | finished. model_malformed is the executor''s own failure (the model answered with nothing usable): its own badge, never counted as a decision Ahmed owes.';

-- ── 2. Done carries evidence a person can open, not a stub ──────────────────
ALTER TABLE public.work_queue DROP CONSTRAINT IF EXISTS work_queue_done_evidence_is_real;
ALTER TABLE public.work_queue
  ADD CONSTRAINT work_queue_done_evidence_is_real CHECK (
    status <> 'done'
    OR (evidence IS NOT NULL AND length(btrim(evidence)) >= 8)
  ) NOT VALID;

-- ── 3. work_queue_close must accept the new reason ──────────────────────────
CREATE OR REPLACE FUNCTION public.work_queue_close(
  p_id         uuid,
  p_token      uuid,
  p_outcome    text,
  p_reason     text DEFAULT NULL,
  p_note       text DEFAULT NULL,
  p_waiting_on text DEFAULT NULL,
  p_evidence   text DEFAULT NULL
)
RETURNS public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.work_queue;
BEGIN
  SELECT * INTO v_row
    FROM public.work_queue
   WHERE id = p_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'work_queue_close: no item %', p_id;
  END IF;
  IF v_row.claim_token IS DISTINCT FROM p_token THEN
    RAISE EXCEPTION 'work_queue_close: claim token does not match item % (the claim was released or belongs to another worker)', p_id;
  END IF;

  IF p_outcome = 'requeue' THEN
    UPDATE public.work_queue
       SET status = 'queued', claimed_by = NULL, claim_token = NULL,
           claimed_at = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  IF p_outcome = 'done' THEN
    UPDATE public.work_queue
       SET status = 'done', stop_reason = 'finished',
           stop_note = COALESCE(NULLIF(btrim(p_note), ''), 'finished'),
           waiting_on = NULL,
           evidence = p_evidence,
           claimed_by = NULL, claim_token = NULL, claimed_at = NULL,
           lease_expires_at = NULL, updated_at = now(), closed_at = now()
     WHERE id = p_id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  IF p_outcome = 'waiting' THEN
    IF p_reason IS NULL OR p_reason NOT IN ('needs_ahmed_decision', 'blocked_station', 'blocked_third_party', 'no_next_action', 'standing_job', 'model_malformed') THEN
      RAISE EXCEPTION 'work_queue_close: outcome waiting needs one of needs_ahmed_decision | blocked_station | blocked_third_party | no_next_action | standing_job | model_malformed (got %)', COALESCE(p_reason, 'null');
    END IF;
    IF p_note IS NULL OR length(btrim(p_note)) = 0 THEN
      RAISE EXCEPTION 'work_queue_close: outcome waiting needs a sentence in p_note — a reason with no words is the failure this queue exists to end';
    END IF;
    UPDATE public.work_queue
       SET status = 'waiting', stop_reason = p_reason, stop_note = btrim(p_note),
           waiting_on = p_waiting_on,
           claimed_by = NULL, claim_token = NULL, claimed_at = NULL,
           lease_expires_at = NULL, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  RAISE EXCEPTION 'work_queue_close: unknown outcome % (use done, waiting or requeue)', p_outcome;
END;
$$;

-- ── 4. The board counts the executor's failures on their own ────────────────
CREATE OR REPLACE VIEW public.work_queue_board AS
SELECT
  count(*) FILTER (WHERE status = 'claimed')                                        AS working,
  count(*) FILTER (WHERE status = 'queued')                                         AS ready,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason IN ('needs_ahmed_decision', 'worker_died')) AS waiting_on_ahmed,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason IN ('blocked_station', 'blocked_third_party', 'no_next_action')) AS waiting_on_outside,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'blocked_station')     AS blocked_station,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'no_next_action')      AS not_actionable,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'standing_job')        AS runs_on_its_own,
  count(*) FILTER (WHERE status = 'done'
                     AND closed_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')) AS finished_today,
  count(*)                                                                           AS total,
  max(now() - created_at) FILTER (WHERE status = 'waiting')                          AS oldest_wait,
  now()                                                                              AS as_of,
  count(*) FILTER (WHERE status = 'waiting' AND stop_reason = 'model_malformed')     AS model_malformed
FROM public.work_queue;
