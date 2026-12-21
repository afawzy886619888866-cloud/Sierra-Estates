-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_082 — A HEARTBEAT ON automation_runs
--
-- Why (2026-12-21): the run ledger opens a row before a job runs (PR #337,
-- merged 16 Dec) and sweeps rows older than ten minutes into `failed` with
-- "worker killed before the job reported its outcome". Two consequences:
--
--   1. A run that is still working and a run that died look identical for ten
--      minutes, so the ledger cannot attribute a kill and the next dispatch
--      cannot tell a live run from a corpse.
--   2. The ten-minute window is the only thing that ends an in-flight row, so
--      every dispatch inside it records a `skipped` row with reason
--      'in_flight' — 77 of them for sync-listings against 25 successes.
--
-- The heartbeat fixes both: the dispatcher touches `heartbeat_at` while the
-- job runs, a row whose heartbeat is fresh is LIVE (in flight), and a row whose
-- heartbeat has stopped is DEAD (killed) — within seconds, not ten minutes.
--
-- Idempotent and additive: a nullable column with no default, so existing rows
-- keep NULL and the code falls back to started_at for them.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.automation_runs
  ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ;

COMMENT ON COLUMN public.automation_runs.heartbeat_at IS
  'Touched by the dispatcher while the job is running (2026-12-21). A run row with a heartbeat older than HEARTBEAT_TTL (90s) is dead, not in flight. NULL on rows written before this column existed — readers fall back to started_at.';
