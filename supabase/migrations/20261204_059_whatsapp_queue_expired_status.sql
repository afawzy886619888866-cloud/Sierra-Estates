-- 20261204_059 — WhatsApp queue: 'expired' terminal status for dead queued jobs
-- ──────────────────────────────────────────────────────────────────────────
-- The agent-fleet threshold check (2026-12-03) found the WhatsApp outreach
-- backlog at 5134 messages against a 250 limit. Root cause: scheduler
-- congestion — GitHub Actions fired only a fraction of the hourly
-- whatsapp-dispatch crons (plus two transient CRON_SECRET resolution
-- failures on 2026-12-03), while enqueue-side traffic kept flowing.
--
-- Messages that were due more than 30 days ago and never dispatched are dead
-- weight: a viewing reminder or follow-up from a month back must not be sent
-- even if a drain eventually reaches it. The daily maintenance cron now
-- flips those rows to 'expired' (lib/server/whatsapp-drain.ts
-- expireStaleQueuedJobs, wired in /api/cron/maintenance), which needs this
-- status to be legal. The threshold backlog query counts only
-- ('queued','pending'), so expired rows leave the alert surface while the
-- row itself (recipient, body, metadata) is preserved for audit.
--
-- Rebuilding the constraint keeps every existing row valid (all previous
-- values are still allowed).

ALTER TABLE public.whatsapp_queue DROP CONSTRAINT IF EXISTS whatsapp_queue_status_check;
ALTER TABLE public.whatsapp_queue ADD CONSTRAINT whatsapp_queue_status_check
    CHECK (status IN ('pending', 'queued', 'processing', 'sending', 'sent',
                      'delivered', 'read', 'failed', 'skipped-quota',
                      'skipped-hours', 'expired'));
