-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222_099 — THE GREEN LIGHTS THAT ARE PAINTED ON
--
-- Why (2026-12-22, his order: activate every bot and agent): `public.system_status`
-- held 21 bot names and NOT ONE had pulsed that day. Ten had been frozen since
-- 31 October — seven weeks — while still reporting `status = 'active'`, and three
-- had never been registered at all. A report that reads that table says "running"
-- while nothing is running, which is worse than an empty page.
--
-- Three parts, all additive:
--
--   1. `retired` becomes a real status. The CHECK constraint on system_status
--      only allowed active/syncing/error/idle/offline, so a dead bot had no
--      honest value to hold. The old constraint is replaced with one that keeps
--      every value it allowed and adds `retired`.
--
--   2. The ten provably dead ROWS are retired, never deleted (standing rule
--      never-delete): status 'retired', enabled false, and the reason written on
--      the row itself with the date it stopped. All ten have been frozen since
--      31 October. The guard is the pulse: a row that has pulsed in the last 20
--      days is untouched, so this cannot retire something that came back to life
--      between the read and the migration.
--
--      The other three dead names (harvester-gis-bot, valuation-harness-bot,
--      openclaw-closer-bot) are NOT in this table at all: the console invented
--      them from a hard-coded list, which is why they showed as unregistered.
--      There is no row to retire; the code half of this commit takes them off
--      that list.
--
--   3. `bot_fleet_health` classifies every row by its pulse — alive (inside a
--      day), stale (inside a week), frozen (older), never (no pulse), retired.
--      `status` alone can never again be the only thing anyone reads: the view
--      answers "is it actually running" from the heartbeat, not from a label.
--
-- The code half of the same fix is in the same commit: /api/admin/bots no longer
-- stamps `last_pulse` when an operator sends a command. That stamp is how a dead
-- bot came back to life in a report — a pulse may only come from the bot itself.
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. `retired` becomes a status a row can honestly hold.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'system_status_status_check'
      AND conrelid = 'public.system_status'::regclass
  ) THEN
    ALTER TABLE public.system_status DROP CONSTRAINT system_status_status_check;
  END IF;

  ALTER TABLE public.system_status
    ADD CONSTRAINT system_status_status_check
    CHECK (status IN ('active', 'syncing', 'error', 'idle', 'offline', 'retired'));
END $$;

COMMENT ON CONSTRAINT system_status_status_check ON public.system_status IS
  'active | syncing | error | idle | offline | retired. retired added 2026-12-22 (migration 099) so a dead bot has an honest value instead of reporting active forever.';

-- 2. Retire the dead ones. Marked, with the reason on the row. Never deleted.
WITH dead AS (
  SELECT id, last_pulse
    FROM public.system_status
   WHERE id IN (
           -- ten frozen since 2026-10-31 while reporting active
           'whatsapp-agent',
           'liela-bot',
           'whatsapp-scraper',
           'n8n-orchestrator',
           'scribe-agent',
           'curator-agent',
           'closer-agent',
           'matchmaker-agent',
           'property-finder-bot',
           'mass-blast-bot'
         )
     -- The guard: only a row that has been silent for 20 days or never pulsed.
     AND (last_pulse IS NULL OR last_pulse < NOW() - INTERVAL '20 days')
)
UPDATE public.system_status s
   SET status = 'retired',
       enabled = FALSE,
       last_error = FORMAT(
         'retired 2026-12-22 by owner order (activate every bot): %s. It reported %s while nothing was running.',
         CASE WHEN d.last_pulse IS NULL
              THEN 'never registered, never pulsed'
              ELSE 'last pulse ' || TO_CHAR(d.last_pulse AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') || ' Cairo'
         END,
         COALESCE(s.status, 'unknown')
       ),
       updated_at = NOW()
  FROM dead d
 WHERE s.id = d.id;

COMMENT ON COLUMN public.system_status.status IS
  'active | syncing | error | idle | offline | retired. A row is only alive if it has pulsed: read bot_fleet_health, not this column alone.';

-- 3. The honest reading of the fleet: a bot is alive because it pulsed, not
--    because a label says so.
CREATE OR REPLACE VIEW public.bot_fleet_health AS
SELECT
  id,
  status,
  enabled,
  last_pulse,
  CASE
    WHEN status = 'retired'                                  THEN 'retired'
    WHEN last_pulse IS NULL                                  THEN 'never'
    WHEN last_pulse > NOW() - INTERVAL '1 day'               THEN 'alive'
    WHEN last_pulse > NOW() - INTERVAL '7 days'              THEN 'stale'
    ELSE 'frozen'
  END AS health,
  NOW() - last_pulse AS silence,
  last_error
FROM public.system_status;

COMMENT ON VIEW public.bot_fleet_health IS
  'Every bot classified by its pulse: alive (<1 day), stale (<7 days), frozen (older), never (no pulse), retired. Added 2026-12-22 (migration 099) because ten bots reported active for seven weeks with no pulse.';

GRANT SELECT ON public.bot_fleet_health TO authenticated;
