-- ═══════════════════════════════════════════════════════════════════════════
-- 20261218_072_shared_task_register.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- Why this exists (owner instruction 2026-12-18, 02:29 Cairo):
--   «لما يبقى في تاسك تتكتب في صفحة الأدمن في صفحة التاسكات، ولما تتعمل نكتب
--    DONE، والصفحة دي تبقى مربوطة بينا كلنا»
--   One register. Every task written into the admin tasks page the moment it
--   appears, marked DONE when it is finished, and that page is the single list
--   the owner, the staff, and the agents all read and write.
--
-- WHY public.followups AGAIN
--   Migration 069 already made followups the one task store behind /admin/tasks
--   (manual, auto-captured, system). This migration does not add a second store
--   and does not move anything: it adds the one fact the register was missing —
--   WHO marked the task DONE — and lets a task say it came from an agent.
--
-- ADDITIVE & IDEMPOTENT — safe to re-run on production. No row is deleted and
-- no existing column is altered; the only data change is the source vocabulary
-- gaining a value.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Who finished it ────────────────────────────────────────────────────────
-- completed_at already records WHEN a task was finished (base table). The
-- register also has to answer WHO, because on a shared board the person who
-- ticks DONE is often not the person it was assigned to: the owner closes a
-- task he did himself, an agent closes one it completed, a colleague closes one
-- that was handed over. Two columns, not one: the id is the durable link to the
-- profile, the name is the audit line that survives that profile being deleted.
ALTER TABLE public.followups
    ADD COLUMN IF NOT EXISTS completed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS completed_by_name TEXT;

COMMENT ON COLUMN public.followups.completed_by IS
    'The staff profile that marked this task DONE (or cancelled it). NULL on rows closed before migration 071, and on rows closed by the API actor.';
COMMENT ON COLUMN public.followups.completed_by_name IS
    'The name shown on the register for who closed the task. Kept as text so the audit line survives the profile being deleted.';

-- The register filters by "who finished" and by "finished this week".
CREATE INDEX IF NOT EXISTS idx_followups_completed_by
    ON public.followups (completed_by, completed_at DESC);

-- ── A task can say it came from an agent ───────────────────────────────────
-- source was ('manual','auto','system'). The register is now written by the
-- agents too (the owner's second Instinct, and the main one), through the
-- token-authenticated API on /api/admin/tasks. Those rows are neither a person
-- typing nor the note parser nor the lead-timers sweep, so they get their own
-- label instead of being mislabelled 'manual'. The check is dropped and
-- re-added under the same name so there is still exactly one vocabulary.
ALTER TABLE public.followups DROP CONSTRAINT IF EXISTS followups_source_check;
ALTER TABLE public.followups
    ADD CONSTRAINT followups_source_check
    CHECK (source IN ('manual', 'auto', 'system', 'api'));

COMMENT ON COLUMN public.followups.source IS
    'manual = a person typed it; auto = the note-capture parser proposed it and a person confirmed; system = a scheduled job created it; api = an agent created it through the token API.';
