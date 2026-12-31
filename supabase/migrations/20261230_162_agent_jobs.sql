-- ═══════════════════════════════════════════════════════════════════════════
-- 20261230_162_agent_jobs.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- Closed-loop execution queue for OpenClaw COO (4 Roles + Watchdog).
-- Every delegated job tracks attempts (default max 2), requires structured
-- proof_of_execution before transitioning to verified_done, and escalates to
-- Ahmed Fawzy on line-2 when max_attempts is exhausted.
--
-- RLS IS ON WITH NO PUBLIC POLICIES: service-role only (same pattern as
-- 20261228_157_push_notifications.sql).
--
-- ADDITIVE & IDEMPOTENT — safe to re-run. No existing table or row is touched.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.agent_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_type TEXT NOT NULL,
    arm TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'running', 'verified_done', 'failed_retry', 'escalated')),
    attempts INT NOT NULL DEFAULT 0,
    max_attempts INT NOT NULL DEFAULT 2,
    proof_of_execution JSONB,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_jobs_status_created
    ON public.agent_jobs (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_jobs_arm_type_created
    ON public.agent_jobs (arm, job_type, created_at DESC);

CREATE OR REPLACE FUNCTION public.set_agent_jobs_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgname = 'trg_agent_jobs_updated_at'
          AND tgrelid = 'public.agent_jobs'::regclass
    ) THEN
        CREATE TRIGGER trg_agent_jobs_updated_at
            BEFORE UPDATE ON public.agent_jobs
            FOR EACH ROW
            EXECUTE FUNCTION public.set_agent_jobs_updated_at();
    END IF;
END $$;

ALTER TABLE public.agent_jobs ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.agent_jobs IS
    'Closed-loop OpenClaw COO job queue with auto-retry (up to max_attempts), proof_of_execution verification, and line-2 CEO escalation. Service-role only.';
