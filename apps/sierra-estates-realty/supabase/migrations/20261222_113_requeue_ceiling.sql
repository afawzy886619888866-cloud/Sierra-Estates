-- ═══════════════════════════════════════════════════════════════════════════
-- 113 — a requeued row stops after three attempts, with the reason on it.
--
-- WHY (2026-12-22). The queue's own rule, from migration 098, is that a worker
-- that dies three times on one item stops it with `worker_died` and a sentence
-- instead of being handed to a fourth worker to die on. But that rule lives in
-- work_queue_release_expired(), which only sees EXPIRED LEASES. A worker that
-- requeues deliberately — the executor, when the model answers nothing — hands
-- the row straight back to `queued` and the counter climbs without limit.
--
-- Found in production the hour the executor went live: the ingest-tiers failure
-- row was claimed and requeued on every fire (attempts 0 -> 2 in half an hour)
-- and would have been claimed forever, starving the 44 rows behind it, because
-- it sits at priority 50 and the claim takes the highest priority first. A row
-- that cannot be worked is a stop, not a turn in a rotation.
--
-- So the ceiling moves into the requeue itself: at the third attempt the row
-- stops with worker_died and the last reason written on it, which is exactly what
-- the owner asked for at 02:30 — an item stops only with a written reason, and
-- the reason here is the one the attempts actually produced.
--
-- Additive: CREATE OR REPLACE of one function, same name, one defaulted parameter
-- added. Nothing dropped, no row touched.
-- ═══════════════════════════════════════════════════════════════════════════

-- Adding a defaulted parameter creates a SECOND signature rather than replacing
-- the first, and a 4-argument call then fails with "is not unique". Drop the old
-- one explicitly; the 5-argument version takes every existing call.
DROP FUNCTION IF EXISTS public.work_queue_requeue_with_reason(uuid, uuid, text, text);

CREATE OR REPLACE FUNCTION public.work_queue_requeue_with_reason(
  p_id           uuid,
  p_token        uuid,
  p_reason       text,
  p_output       text DEFAULT NULL,
  p_max_attempts int  DEFAULT 3
)
RETURNS public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.work_queue;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'work_queue_requeue_with_reason: a requeue needs a reason — a bot retrying blind is the thing this fixes';
  END IF;

  SELECT * INTO v_row FROM public.work_queue WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'work_queue_requeue_with_reason: no item %', p_id;
  END IF;
  IF v_row.claim_token IS DISTINCT FROM p_token THEN
    RAISE EXCEPTION 'work_queue_requeue_with_reason: claim token does not match item % (the claim was released or belongs to another worker)', p_id;
  END IF;

  -- The ceiling: a row that has now been attempted p_max_attempts times stops,
  -- with the reason that stopped it written on it.
  IF v_row.attempts >= GREATEST(p_max_attempts, 1) THEN
    UPDATE public.work_queue
       SET status           = 'waiting',
           stop_reason      = 'worker_died',
           stop_note        = left(btrim(p_reason), 900) || ' — stopped after ' || v_row.attempts || ' attempts',
           waiting_on       = NULL,
           claimed_by       = NULL,
           claim_token      = NULL,
           claimed_at       = NULL,
           lease_expires_at = NULL,
           last_failure     = left(btrim(p_reason), 1000),
           last_failure_at  = now(),
           last_output      = CASE WHEN p_output IS NULL THEN last_output ELSE left(p_output, 2000) END,
           updated_at       = now()
     WHERE id = p_id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  UPDATE public.work_queue
     SET status           = 'queued',
         claimed_by       = NULL,
         claim_token      = NULL,
         claimed_at       = NULL,
         lease_expires_at = NULL,
         last_failure     = left(btrim(p_reason), 1000),
         last_failure_at  = now(),
         last_output      = CASE WHEN p_output IS NULL THEN last_output ELSE left(p_output, 2000) END,
         updated_at       = now()
   WHERE id = p_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION public.work_queue_requeue_with_reason(uuid, uuid, text, text, int) IS
  'Hand a row back with the reason it failed and what it produced. At the attempt ceiling (default 3) it stops as worker_died with that reason, instead of being handed to a fourth worker to die on.';
