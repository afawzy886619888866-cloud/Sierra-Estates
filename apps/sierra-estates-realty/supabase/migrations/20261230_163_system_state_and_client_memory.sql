-- Migration 160: Unified system_state (Guardian / branch / PR / service health)
--                and shared line-2 client_memory (Leila + OpenClaw failover).
-- Applied ONLY via .github/workflows/deploy-supabase.yml (never manual SQL).
-- Idempotent and append-only (no DROP TABLE, no DELETE).

CREATE TABLE IF NOT EXISTS public.system_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_key text NOT NULL UNIQUE,
  category text NOT NULL CHECK (
    category IN ('service_health', 'active_branch', 'open_pr', 'guardian_check', 'sync_status')
  ),
  status text NOT NULL,
  branch_name text,
  pr_number integer,
  commit_sha text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by text NOT NULL DEFAULT 'sierra-guardian',
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_system_state_category_updated
  ON public.system_state (category, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_system_state_branch_name
  ON public.system_state (branch_name)
  WHERE branch_name IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_system_state_pr_number
  ON public.system_state (pr_number)
  WHERE pr_number IS NOT NULL;

ALTER TABLE public.system_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.system_state FROM anon;
GRANT SELECT ON public.system_state TO authenticated;
GRANT ALL ON public.system_state TO service_role;

DROP POLICY IF EXISTS system_state_service_all ON public.system_state;
CREATE POLICY system_state_service_all
  ON public.system_state
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS system_state_authenticated_read ON public.system_state;
CREATE POLICY system_state_authenticated_read
  ON public.system_state
  FOR SELECT
  USING (auth.role() = 'authenticated');

-- ─── Shared line-2 client_memory (Leila + OpenClaw Primary/Fallback) ─────────

CREATE TABLE IF NOT EXISTS public.client_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_phone text NOT NULL UNIQUE,
  channel_line text NOT NULL DEFAULT 'line-2' CHECK (channel_line = 'line-2'),
  client_name text,
  active_agent text NOT NULL DEFAULT 'leila' CHECK (active_agent IN ('leila', 'openclaw')),
  stage text NOT NULL DEFAULT 'greeting',
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  turns jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_cited_unit_codes text[] NOT NULL DEFAULT '{}'::text[],
  handoff_reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_client_memory_updated_at
  ON public.client_memory (updated_at DESC);

ALTER TABLE public.client_memory ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.client_memory FROM anon, authenticated;
GRANT ALL ON public.client_memory TO service_role;

DROP POLICY IF EXISTS client_memory_service_all ON public.client_memory;
CREATE POLICY client_memory_service_all
  ON public.client_memory
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');
