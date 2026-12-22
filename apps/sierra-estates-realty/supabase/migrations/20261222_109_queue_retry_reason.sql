-- ═══════════════════════════════════════════════════════════════════════════
-- 109 — a requeued row carries WHY, and the next attempt reads it.
--
-- WHY (2026-12-22, the owner's 02:02 instruction, "go back to each bot so each
-- one knows what did not work and does it"). Migration 105 put a failing job on
-- the queue, but a row that goes back on the queue without a reason is a bot
-- retrying blind: same prompt, same inputs, same failure, one attempt closer to
-- worker_died. The reason existed only in agent_executions, which no bot reads.
--
-- So the queue row itself remembers: the reason the last attempt gave up, when,
-- and what that attempt produced. The next claim reads it and puts it in the
-- prompt, so attempt two is informed rather than identical.
--
-- Additive only: three nullable columns and one function. Nothing dropped, no row
-- touched, and a row that has never failed carries NULLs and reads exactly as
-- before.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.work_queue
  ADD COLUMN IF NOT EXISTS last_failure    text,
  ADD COLUMN IF NOT EXISTS last_failure_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_output     text;

COMMENT ON COLUMN public.work_queue.last_failure IS
  'Why the last attempt put this row back on the queue. Read by the next claim and put in its prompt.';
COMMENT ON COLUMN public.work_queue.last_failure_at IS
  'When that attempt failed.';
COMMENT ON COLUMN public.work_queue.last_output IS
  'What the last attempt actually produced, so the next one does not start from nothing.';

-- ───────────────────────────────────────────────────────────────────────────
-- Requeue, with the reason attached.
--
-- Deliberately not a variant of work_queue_close(): close's requeue branch exists
-- to hand an item back and nothing else, and it has no place to put a reason. A
-- requeue with no reason is refused here — that refusal is the whole point.
-- ───────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.work_queue_requeue_with_reason(
  p_id     uuid,
  p_token  uuid,
  p_reason text,
  p_output text DEFAULT NULL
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

COMMENT ON FUNCTION public.work_queue_requeue_with_reason(uuid, uuid, text, text) IS
  'Hand a row back to the queue with the reason it failed and what it produced, so the next claim is informed. Refuses an empty reason.';
