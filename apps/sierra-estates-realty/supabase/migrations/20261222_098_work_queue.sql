-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222_098 — ONE WORK QUEUE THE BOTS PULL FROM
--
-- Why (2026-12-22, his question at 02:30): "three bots are running, so why do I
-- wake up to 58 tasks that were not done?" Because there was no queue. Each bot
-- took one thing, finished it and stopped; nothing walked the rest of the list,
-- so the list only grew while everything waited for him.
--
-- What this adds, and nothing else:
--
--   1. public.work_queue — one row per piece of work, whichever list it came
--      from (an Instinct todo, a staff task, a manual entry). It is the queue;
--      the lists stay the lists.
--
--   2. An atomic claim. work_queue_claim() hands an item to exactly one worker
--      with a lease, using FOR UPDATE SKIP LOCKED, so two bots can never take
--      the same row. A claim whose lease runs out comes back by itself
--      (work_queue_release_expired), so the queue cannot fill with items
--      nobody is working.
--
--   3. A written reason on every stop, enforced by a CHECK. A row that is not
--      queued and not claimed cannot exist without a stop_reason AND a
--      stop_note. Silence is not a stop reason — that is the failure he has
--      been living with — so Postgres refuses the row instead of trusting a
--      bot to remember. 'done' additionally cannot exist without evidence,
--      because a green log is not evidence (agents/fleet.json, rules).
--
--   4. work_queue_board — the four lanes and their counts in one query, which
--      is what /admin/queue renders. He should not have to read a report to
--      know what is being worked on.
--
-- NOT HERE: no scheduler. The pump rides the 15-minute Cloudflare slot that
-- already fires tasks-reminders (lib/server/cron-dispatch.ts), so this costs no
-- new Cron Trigger, no new secret and no second clock.
--
-- Additive only: new table, new functions, new view, new policy. Nothing
-- dropped, nothing edited, no existing row touched (standing rule never-delete).
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.work_queue (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Where the item came from. The source stays authoritative for whether the
  -- item is still open; the queue is authoritative for who is on it and what
  -- it is waiting for.
  source            text NOT NULL,
  source_ref        text NOT NULL,

  title             text NOT NULL,
  detail            text,

  -- The lane that owns it — the agent ids in agents/fleet.json, so a bot's
  -- pull is bounded by the paths it already owns.
  lane              text NOT NULL DEFAULT 'automation',

  -- The one step a bot can take next, in one line. Null means nobody has
  -- written one, and that is a stop reason, not a licence to sit.
  next_action       text,

  priority          int  NOT NULL DEFAULT 0,

  status            text NOT NULL DEFAULT 'queued',

  -- Why it is not being worked on. Every non-queued, non-claimed row carries
  -- one, with a sentence a person can read.
  stop_reason       text,
  stop_note         text,
  waiting_on        text,

  claimed_by        text,
  claim_token       uuid,
  claimed_at        timestamptz,
  lease_expires_at  timestamptz,
  attempts          int NOT NULL DEFAULT 0,

  -- Done means something another person can open: a URL, a row, a screenshot.
  evidence          text,

  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  closed_at         timestamptz,

  CONSTRAINT work_queue_source_ref_unique UNIQUE (source, source_ref),

  CONSTRAINT work_queue_status_known CHECK (
    status IN ('queued', 'claimed', 'waiting', 'done')
  ),

  CONSTRAINT work_queue_reason_known CHECK (
    stop_reason IS NULL OR stop_reason IN (
      'needs_ahmed_decision',
      'blocked_station',
      'blocked_third_party',
      'no_next_action',
      'worker_died',
      'standing_job',
      'finished'
    )
  ),

  -- The heart of it: silence is not a stop reason.
  CONSTRAINT work_queue_stop_needs_a_reason CHECK (
    (status IN ('queued', 'claimed') AND stop_reason IS NULL AND stop_note IS NULL)
    OR
    (status = 'waiting'
      AND stop_reason IN ('needs_ahmed_decision', 'blocked_station', 'blocked_third_party', 'no_next_action', 'worker_died', 'standing_job')
      AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
    OR
    (status = 'done'
      AND stop_reason = 'finished'
      AND stop_note IS NOT NULL AND length(btrim(stop_note)) > 0)
  ),

  -- Done carries evidence.
  CONSTRAINT work_queue_done_needs_evidence CHECK (
    status <> 'done' OR (evidence IS NOT NULL AND length(btrim(evidence)) > 0)
  ),

  -- A claim is a lease, and a lease has an end.
  CONSTRAINT work_queue_claimed_has_a_lease CHECK (
    status <> 'claimed'
    OR (claimed_by IS NOT NULL AND claim_token IS NOT NULL
        AND claimed_at IS NOT NULL AND lease_expires_at IS NOT NULL)
  )
);

COMMENT ON TABLE public.work_queue IS
  'One row per piece of work. Bots pull from here with work_queue_claim(); every row that is not queued or claimed carries a written stop_reason and stop_note. Added 2026-12-22 (migration 098).';

COMMENT ON COLUMN public.work_queue.stop_reason IS
  'needs_ahmed_decision | blocked_station | blocked_third_party | no_next_action | worker_died | standing_job | finished. Enforced together with stop_note by work_queue_stop_needs_a_reason: a row cannot stop silently.';

-- The claim query reads exactly this shape: eligible rows, best first.
CREATE INDEX IF NOT EXISTS work_queue_pullable_idx
  ON public.work_queue (status, lane, priority DESC, created_at)
  WHERE status = 'queued';

-- The board reads the lanes; the lease sweep reads the expiries.
CREATE INDEX IF NOT EXISTS work_queue_lease_idx
  ON public.work_queue (lease_expires_at)
  WHERE status = 'claimed';

CREATE INDEX IF NOT EXISTS work_queue_lane_idx
  ON public.work_queue (status, stop_reason, updated_at DESC);

-- ───────────────────────────────────────────────────────────────────────────
-- Claim one or more items for one worker.
--
-- SKIP LOCKED is what makes two bots safe: the second caller walks past the
-- rows the first has locked instead of waiting for them, so a claim is never
-- duplicated and never serialised behind someone else's work.
-- ───────────────────────────────────────────────────────────────────────────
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
  'Atomically claim up to p_limit queued items for p_worker with a lease. FOR UPDATE SKIP LOCKED, so two workers never take the same row. Returns the claimed rows including claim_token.';

-- ───────────────────────────────────────────────────────────────────────────
-- A lease that runs out comes back to the queue — unless the item has now
-- killed three claims, in which case it stops with a reason instead of being
-- handed to a fourth bot to die on.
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
    SELECT id, claimed_by, attempts
      FROM public.work_queue
     WHERE status = 'claimed'
       AND lease_expires_at < now()
     FOR UPDATE SKIP LOCKED
  ), back AS (
    UPDATE public.work_queue w
       SET status = 'queued',
           claimed_by = NULL,
           claim_token = NULL,
           claimed_at = NULL,
           lease_expires_at = NULL,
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
  'Returns expired claims to the queue. An item whose claims keep dying stops with stop_reason worker_died and a sentence naming the dead worker, instead of being handed to a fourth bot.';

-- ───────────────────────────────────────────────────────────────────────────
-- Report an outcome. The token proves the caller holds the claim, so a bot
-- cannot close an item it was not given.
-- ───────────────────────────────────────────────────────────────────────────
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
    IF p_reason IS NULL OR p_reason NOT IN ('needs_ahmed_decision', 'blocked_station', 'blocked_third_party', 'no_next_action', 'standing_job') THEN
      RAISE EXCEPTION 'work_queue_close: outcome waiting needs one of needs_ahmed_decision | blocked_station | blocked_third_party | no_next_action | standing_job (got %)', COALESCE(p_reason, 'null');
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
  'Close a claimed item: done (needs evidence), waiting (needs a reason and a sentence), or requeue. The claim token is checked, so a bot can only close what it claimed.';

-- ───────────────────────────────────────────────────────────────────────────
-- Keep a long claim alive. Optional; a worker that knows it will take longer
-- than the lease calls this instead of losing the item mid-flight.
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
         updated_at = now()
   WHERE id = p_id AND claim_token = p_token AND status = 'claimed'
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'work_queue_heartbeat: no live claim on item % for that token', p_id;
  END IF;
  RETURN v_row;
END;
$$;

-- ───────────────────────────────────────────────────────────────────────────
-- The board: four lanes, one query, no report to read.
--
--   working            — claimed and inside its lease right now
--   waiting_on_ahmed   — his decision, or an item that keeps killing bots
--   waiting_on_outside — a system we run, a third party, or not actionable
--   finished_today     — closed with evidence since Cairo midnight
-- ───────────────────────────────────────────────────────────────────────────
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
  now()                                                                              AS as_of
FROM public.work_queue;

COMMENT ON VIEW public.work_queue_board IS
  'The four lanes /admin/queue renders: working, ready, waiting on Ahmed, waiting on outside, finished today. One query, no report.';

-- ───────────────────────────────────────────────────────────────────────────
-- Access. Staff read the board through the admin API (service role); nothing
-- anonymous reads it and only the service role writes. The claim functions are
-- SECURITY DEFINER so a worker never needs table grants of its own.
-- ───────────────────────────────────────────────────────────────────────────
ALTER TABLE public.work_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS work_queue_staff_read ON public.work_queue;
CREATE POLICY work_queue_staff_read ON public.work_queue
  FOR SELECT TO authenticated USING (true);

GRANT SELECT ON public.work_queue TO authenticated;
GRANT SELECT ON public.work_queue_board TO authenticated;

REVOKE ALL ON FUNCTION public.work_queue_claim(text, int, int, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.work_queue_release_expired(int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.work_queue_close(uuid, uuid, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.work_queue_heartbeat(uuid, uuid, int) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.work_queue_claim(text, int, int, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.work_queue_release_expired(int) TO service_role;
GRANT EXECUTE ON FUNCTION public.work_queue_close(uuid, uuid, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.work_queue_heartbeat(uuid, uuid, int) TO service_role;
