-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214_065_staff_task_module.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- Why this exists (owner instruction 2026-12-14): every employee needs their
-- own task list inside the admin — each task with a due date AND time, a
-- reminder that arrives at the right moment, and tasks that can be created
-- manually or captured automatically from a short note ("معاينة مع العميل
-- يوم الأحد الساعة ٥").
--
-- WHY public.followups AND NOT A NEW tasks TABLE
--   public.followups already IS the staff task table: title, notes, due_at,
--   status, priority, agent_id (the assignee), created_by. It is already
--   written by the lead-timers cron (SLA follow-ups), already served by
--   /api/admin/followups and already rendered by the FollowupsQueue panel.
--   A second table would have split the same work across two systems and made
--   "my tasks" wrong in both. This migration therefore EXTENDS followups with
--   the columns the module needs, and changes nothing that already works.
--
-- ADDITIVE & IDEMPOTENT — safe to re-run on production. No existing column is
-- altered, no existing row is deleted, and the only UPDATE touches the new
-- remind_at column.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.followups
    -- where the row came from: a human typed it, the note-capture parser
    -- proposed it, or a scheduled job created it (lead-timers SLA drafts).
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual',
    -- what the task is about, so a task can point at a request, a lead, a unit,
    -- a viewing or a deal without five nullable FK columns.
    ADD COLUMN IF NOT EXISTS linked_type TEXT,
    ADD COLUMN IF NOT EXISTS linked_id TEXT,
    -- who created it, by name, for the audit line in the task card
    -- (created_by already holds the profile id / email).
    ADD COLUMN IF NOT EXISTS created_by_name TEXT,
    -- the original note the parser read, kept verbatim so a wrong proposal can
    -- always be traced back to what the person actually wrote.
    ADD COLUMN IF NOT EXISTS capture_text TEXT,
    ADD COLUMN IF NOT EXISTS capture_confidence NUMERIC(3, 2),
    -- reminder bookkeeping. remind_at is the moment the reminder is owed
    -- (due_at minus the lead time); reminder_sent_at is set only when a
    -- message really went out, never on a dry run.
    ADD COLUMN IF NOT EXISTS remind_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reminder_status TEXT,
    ADD COLUMN IF NOT EXISTS reminder_error TEXT,
    ADD COLUMN IF NOT EXISTS reminder_chat_id TEXT;

-- Vocabulary guards. Added in a DO block because ADD CONSTRAINT has no
-- IF NOT EXISTS form.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'followups_source_check'
    ) THEN
        ALTER TABLE public.followups
            ADD CONSTRAINT followups_source_check
            CHECK (source IN ('manual', 'auto', 'system'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'followups_linked_type_check'
    ) THEN
        ALTER TABLE public.followups
            ADD CONSTRAINT followups_linked_type_check
            CHECK (linked_type IS NULL OR linked_type IN ('client_request', 'lead', 'unit', 'viewing', 'deal'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'followups_reminder_status_check'
    ) THEN
        ALTER TABLE public.followups
            ADD CONSTRAINT followups_reminder_status_check
            CHECK (reminder_status IS NULL OR reminder_status IN ('sent', 'skipped_no_channel', 'failed'));
    END IF;
END $$;

-- The tasks page filters by assignee + status and orders by due_at.
CREATE INDEX IF NOT EXISTS idx_followups_assignee_due
    ON public.followups (agent_id, status, due_at);

-- The reminder sweep only ever looks at rows that are still owed a reminder.
CREATE INDEX IF NOT EXISTS idx_followups_reminder_due
    ON public.followups (remind_at)
    WHERE reminder_sent_at IS NULL AND remind_at IS NOT NULL;

-- Existing rows get a reminder slot derived from their due date so the sweep
-- can see them; this is the only write to existing rows and it fills a column
-- that did not exist before.
UPDATE public.followups
   SET remind_at = due_at - INTERVAL '30 minutes'
 WHERE remind_at IS NULL
   AND due_at IS NOT NULL;

-- ── Delegation and the status vocabulary people actually use ──────────────
-- Owner instruction 2026-12-14: tasks move between people (he assigns to
-- Amnah, Amnah assigns back), and the states are the ones they say out loud:
-- done, "I'll do it within N days", and "waiting on someone else".
ALTER TABLE public.followups
    -- who handed the task over (NULL = the assignee created it themselves)
    ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS assigned_by_name TEXT,
    -- "will be done within N days": the promise, stored as both the duration he
    -- picked and the instant it lands on, so a later change of N recomputes it.
    ADD COLUMN IF NOT EXISTS defer_days INT,
    ADD COLUMN IF NOT EXISTS promised_by TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'followups_defer_days_check') THEN
        ALTER TABLE public.followups
            ADD CONSTRAINT followups_defer_days_check
            CHECK (defer_days IS NULL OR (defer_days >= 1 AND defer_days <= 90));
    END IF;
END $$;

-- Extend the status vocabulary: waiting on someone else, and deferred with a
-- promise. Re-adding the same constraint name keeps one vocabulary instead of
-- adding a second status column that would drift.
ALTER TABLE public.followups DROP CONSTRAINT IF EXISTS followups_status_check;
ALTER TABLE public.followups
    ADD CONSTRAINT followups_status_check
    CHECK (status IN ('pending', 'in_progress', 'overdue', 'completed', 'cancelled', 'waiting', 'deferred'));

CREATE INDEX IF NOT EXISTS idx_followups_assigned_by
    ON public.followups (assigned_by, status);

-- The lead-timers automation has written one "Auto-timer: ..." followup per
-- stale lead (34,000+ rows in production). Those are a pipeline report, not a
-- person's task, so they are labelled source='system' here. The board and the
-- reminder sweep exclude that label; the dashboard shows the backlog as its own
-- number. Without this the DEFAULT 'manual' above would claim a person wrote
-- every one of them.
UPDATE public.followups
   SET source = 'system'
 WHERE source = 'manual'
   AND (title LIKE 'Auto-timer:%' OR created_by = 'lead-timers');

DROP TRIGGER IF EXISTS followups_updated_at ON public.followups;
CREATE TRIGGER followups_updated_at
    BEFORE UPDATE ON public.followups
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.followups IS
    'Staff tasks (and lead follow-ups). agent_id is the assignee. Since migration 065 this is the single task store behind /admin/tasks: manual, auto-captured (source=auto, capture_text keeps the original note) and system-generated (lead-timers) rows live here together.';
COMMENT ON COLUMN public.followups.source IS
    'manual = a person typed it; auto = the note-capture parser proposed it and a person confirmed; system = a scheduled job created it.';
COMMENT ON COLUMN public.followups.remind_at IS
    'When the reminder is owed (due_at minus lead time). The reminder sweep sends once and stamps reminder_sent_at.';
COMMENT ON COLUMN public.followups.reminder_status IS
    'sent = a Telegram message really left; skipped_no_channel = the assignee has no chat id yet; failed = the send errored (see reminder_error).';
