-- 20261203_058 — Security hardening: RPC auth gate + RLS on agent LLM tables
-- ──────────────────────────────────────────────────────────────────────────
-- Closes three gaps found in the 2026-12-03 security audit:
--
-- 1. rpc_update_unit_field (schema.sql:3020, migration 049) is a
--    SECURITY DEFINER function with no auth check and no REVOKE from
--    PUBLIC: any caller holding only the publishable anon key could patch
--    listings (contact_status, listing_status, price, score_tier)
--    bypassing RLS. Recreated here with an is_staff()/service-role gate
--    and EXECUTE revoked from PUBLIC. No application code calls it today
--    (verified by repo grep), so tightening breaks nothing.
--
-- 2. agent_llm_providers / agent_llm_usage_log (migration 053) were
--    created with NO row-level security: an anon caller could read the
--    routing table, flip `enabled`, or rewrite `base_url` — the worker
--    then calls attacker-chosen URLs with the real API keys. Both tables
--    get RLS enabled with service-role-only policies (the admin LLM
--    Router window talks to the DB through the service role).
--
-- 3. RLS drift: map_sheet_entries and viewing_feedback carry policies in
--    schema.sql but the ENABLE ROW LEVEL SECURITY statements live only in
--    migrations 018/015 (policies are inert without the RLS flag);
--    unified_memory / agent_executions depend on schema.sql having it.
--    ENABLE is applied here idempotently for every table, so any install
--    path (schema.sql-only, migrations-only, or both) ends protected.
--
-- Non-destructive: no data is dropped or rewritten; table/function
-- definitions are replaced in place, idempotently.
-- ──────────────────────────────────────────────────────────────────────────

-- ─── 1. rpc_update_unit_field: auth gate + EXECUTE restricted ───────────
CREATE OR REPLACE FUNCTION public.rpc_update_unit_field(
  p_unit_id TEXT,
  p_expected_version INTEGER DEFAULT NULL,
  p_patch JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current_version INTEGER;
  v_new_version INTEGER;
  v_updated_at TIMESTAMPTZ := NOW();
BEGIN
  -- Auth gate: only staff (via is_staff()) or the service role may patch
  -- listings through this SECURITY DEFINER path. is_staff() is STABLE and
  -- reads profiles via auth.uid(); the service role is detected by the
  -- JWT role claim PostgREST sets on service-key calls.
  IF NOT (
    public.is_staff()
    OR current_setting('request.jwt.claims.role', true) = 'service_role'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COALESCE(version_id, 1)
    INTO v_current_version
    FROM public.listings
   WHERE id::text = p_unit_id OR code = p_unit_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF p_expected_version IS NOT NULL AND v_current_version <> p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'version_conflict', 'current_version', v_current_version);
  END IF;

  v_new_version := v_current_version + 1;

  UPDATE public.listings
     SET contact_status = COALESCE(NULLIF(p_patch->>'contact_status', ''), contact_status),
         listing_status = COALESCE(NULLIF(p_patch->>'listing_status', ''), listing_status),
         price = CASE
           WHEN (p_patch ? 'price') AND NULLIF(p_patch->>'price', '') IS NOT NULL
             THEN (p_patch->>'price')::numeric
           WHEN (p_patch ? 'price_egp') AND NULLIF(p_patch->>'price_egp', '') IS NOT NULL
             THEN (p_patch->>'price_egp')::numeric
           ELSE price
         END,
         score_tier = COALESCE(NULLIF(p_patch->>'score_tier', ''), score_tier),
         version_id = v_new_version,
         updated_at = v_updated_at
   WHERE id::text = p_unit_id OR code = p_unit_id;

  RETURN jsonb_build_object('ok', true, 'version_id', v_new_version, 'updated_at', v_updated_at);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_update_unit_field(TEXT, INTEGER, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_update_unit_field(TEXT, INTEGER, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_update_unit_field(TEXT, INTEGER, JSONB) TO authenticated;

-- ─── 2. RLS on the agent LLM router tables (service-role only) ───────────
ALTER TABLE public.agent_llm_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_llm_usage_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agent_llm_providers_service_only ON public.agent_llm_providers;
CREATE POLICY agent_llm_providers_service_only
  ON public.agent_llm_providers
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS agent_llm_usage_log_service_only ON public.agent_llm_usage_log;
CREATE POLICY agent_llm_usage_log_service_only
  ON public.agent_llm_usage_log
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ─── 3. RLS drift: enforce the flag on every table that has policies ────
-- (Idempotent: enabling an already-enabled table is a no-op.)
ALTER TABLE public.map_sheet_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.viewing_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.unified_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_executions ENABLE ROW LEVEL SECURITY;
