-- ═══════════════════════════════════════════════════════════════════════════
-- 108 — the queue gets an executor, and it is OFF until the owner says so.
--
-- WHY (2026-12-22). The queue was built, seeded with 44 ready items, and nothing
-- ever claimed one: 0 rows claimed, 0 attempts, 12 hours. The only thing in the
-- repo that could take a row and do its next_action was the runner on his
-- Windows station, and he has taken the station out of the plan. So the queue
-- was a board, not a work distributor.
--
-- This is the switchboard for a cloud executor: one row, one place, so the thing
-- that spends tokens can be stopped with an UPDATE instead of a deploy.
--
-- DEFAULT OFF, TWICE. The route is inert unless QUEUE_EXECUTOR_ENABLED=1 in the
-- environment AND this row says enabled. Either one stops it. The owner has not
-- agreed to spend tokens per item, so nothing here may run before he does.
--
-- The caps are the other half of that: a per-item output cap so one pathological
-- row cannot drain a quota, and a daily cap on items and on estimated tokens so
-- a loop cannot either. Estimates are the executor's own (characters / 4); the
-- free providers this stack routes to do not return usage, and pretending to a
-- precise number would be worse than a stated estimate.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.queue_executor_state (
  -- One row, always id 1. A second row would be a second answer to "is it on".
  id               int PRIMARY KEY DEFAULT 1,
  enabled          boolean NOT NULL DEFAULT false,
  daily_item_cap   int NOT NULL DEFAULT 20,
  item_token_cap   int NOT NULL DEFAULT 800,
  daily_token_cap  int NOT NULL DEFAULT 20000,
  note             text,
  updated_by       text,
  updated_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT queue_executor_state_one_row CHECK (id = 1),
  CONSTRAINT queue_executor_state_caps_sane CHECK (
    daily_item_cap BETWEEN 0 AND 500
    AND item_token_cap BETWEEN 100 AND 8000
    AND daily_token_cap BETWEEN 0 AND 2000000
  )
);

INSERT INTO public.queue_executor_state (id, enabled, note, updated_by)
VALUES (
  1,
  false,
  'Off. A cloud executor that claims a row and works its next action was asked for on 2026-12-22 but it spends tokens per item, so it runs only after Ahmed says yes. Turn on: update queue_executor_state set enabled = true, updated_by = ''<who>'' where id = 1; Kill it: set enabled = false. No deploy either way.',
  'migration 108'
)
ON CONFLICT (id) DO NOTHING;

COMMENT ON TABLE public.queue_executor_state IS
  'The cloud queue executor''s one switch and its caps. Default off; flipping enabled is the kill switch and needs no deploy.';

-- What the executor has already spent today (UTC), so the daily caps are a fact
-- rather than a counter in a process that restarts.
CREATE OR REPLACE VIEW public.queue_executor_today AS
SELECT
  count(*) FILTER (WHERE status <> 'skipped')                                        AS items_today,
  COALESCE(sum((output_payload->>'tokensEstimate')::int)
           FILTER (WHERE status <> 'skipped'), 0)                                    AS tokens_today,
  count(*)                                                                           AS runs_today,
  max(created_at)                                                                    AS last_run_at
FROM public.agent_executions
WHERE agent_name = 'queue-executor'
  AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC');

COMMENT ON VIEW public.queue_executor_today IS
  'Items and estimated tokens the queue executor has spent since 00:00 UTC. The daily caps read this, not a process counter.';

-- RLS: readable by staff, written only by the service role. Same shape as
-- work_queue, so the admin screens can read it and nothing else can change it.
ALTER TABLE public.queue_executor_state ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'queue_executor_state' AND policyname = 'queue_executor_state_staff_read'
  ) THEN
    CREATE POLICY queue_executor_state_staff_read ON public.queue_executor_state
      FOR SELECT TO authenticated USING (true);
  END IF;
END $$;
