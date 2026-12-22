-- A run that is killed leaves a trail instead of nothing.
--
-- WHY (2026-12-22). The 13:27 ingest run was killed by the Worker after 5 min
-- 38 s. It never reached `finishRun`, so its row carries no report, no counters
-- and no warning of its own: the only text on it is the dispatcher sweep's
-- guess ("worker killed, Cloudflare 1102 class"). The next attempt then starts
-- from zero knowledge of where the previous one died.
--
-- WHAT. One line appended to `tier_ingest_runs.warnings` per phase, in a single
-- subrequest, from the run itself. A completed run still ends with the report's
-- own warnings (finishRun replaces them); a killed run keeps the trail, which
-- is the whole point.

CREATE OR REPLACE FUNCTION public.rpc_append_ingest_progress(
  p_run_id uuid,
  p_line text
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  -- `warnings` is jsonb, not text[]: the first version of this function used
  -- array_append and the Management API refused it with 42804 (COALESCE types
  -- jsonb and text[] cannot be matched). The column stays jsonb because the
  -- report writes it that way; the append is a jsonb || jsonb.
  UPDATE public.tier_ingest_runs
     SET warnings = COALESCE(warnings, '[]'::jsonb)
                    || to_jsonb(left(COALESCE(p_line, ''), 500))
   WHERE id = p_run_id;
$function$;

REVOKE ALL ON FUNCTION public.rpc_append_ingest_progress(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_append_ingest_progress(uuid, text) TO service_role;

COMMENT ON FUNCTION public.rpc_append_ingest_progress(uuid, text) IS
  'Append one progress line to a tier_ingest_runs row while the run is still going. A killed run keeps these lines; a completed run replaces them with its report.';
