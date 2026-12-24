-- 2026-12-24. work_queue_close refused the reason the attempt ceiling uses.
--
-- WHY. The executor closes a row past its attempt ceiling as `needs_a_person`
-- (ATTEMPT_CEILING = 5, lib/server/queue-executor.ts). The table CHECK accepts
-- that reason once migration 138 is applied - but work_queue_close() carries its
-- own hardcoded list of reasons, the list from migration 122, and it does not
-- contain it. So every ceiling close raised:
--
--   work_queue_close: outcome waiting needs one of needs_ahmed_decision |
--   blocked_station | blocked_third_party | no_next_action | standing_job |
--   model_malformed (got needs_a_person)
--
-- The executor caught that, logged a warning and returned WITHOUT releasing the
-- claim. The row stayed claimed until its lease ran out, the pump requeued it,
-- and the next fire claimed it and hit the same wall - one attempt and fifteen
-- minutes per fire, forever.
--
-- Measured on row bbfd81a1-676c-4b48-8c79-ad7529f9d143 at 13:22Z on 24 December:
-- 24 attempts, claimed at 13:16:06Z with a lease to 13:31:06Z, and the board
-- reading working=1 with nothing moving. The ceiling has never closed a row.
--
-- WHY THIS IS A FUNCTION AND NOT A CONSTRAINT. The rule has two gates: the
-- table's CHECK (migration 138) and this function's list. Migration 138 changed
-- one of them, and changing one gate is not changing the rule. This is the
-- function's half, and it is the half that runs on every close.
--
-- HOW TO KNOW IT WORKED. After this is applied, the next fire of the 15-minute
-- slot closes that row instead of leaving it claimed:
--
--   select status, stop_reason, attempts, claimed_by
--     from work_queue
--    where id = 'bbfd81a1-676c-4b48-8c79-ad7529f9d143';
--
-- It must read status 'waiting', stop_reason 'needs_a_person', claimed_by null.
-- The board's working lane drops to 0 and that row stops consuming attempts.
--
-- Additive only: CREATE OR REPLACE of one function, no table change, no row
-- touched, no data moved.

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
    IF p_reason IS NULL OR p_reason NOT IN ('needs_ahmed_decision', 'needs_a_person', 'blocked_station', 'blocked_third_party', 'no_next_action', 'standing_job', 'model_malformed') THEN
      RAISE EXCEPTION 'work_queue_close: outcome waiting needs one of needs_ahmed_decision | needs_a_person | blocked_station | blocked_third_party | no_next_action | standing_job | model_malformed (got %)', COALESCE(p_reason, 'null');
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

COMMENT ON FUNCTION public.work_queue_close(uuid, uuid, text, text, text, text, text) IS
  'Close a claimed item: done (needs evidence), waiting (needs a reason and a sentence), or requeue. The claim token is checked, so a bot can only close what it claimed. The waiting reasons include needs_a_person (2026-12-24, migration 140), which the attempt ceiling uses.';
