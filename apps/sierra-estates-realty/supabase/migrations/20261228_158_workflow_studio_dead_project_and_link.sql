-- 158_workflow_studio_dead_project_and_link.sql
--
-- WHY THIS EXISTS (2026-12-28). 012_workflow_studio.sql seeded two workflows
-- whose stored script bodies still name things that no longer exist:
--
--   unit-adder   a hardcoded fallback to https://gaxfqcietzoonlmatiot.supabase.co,
--                a project that was deleted. If NEXT_PUBLIC_SUPABASE_URL were
--                ever unset when that workflow ran, it would have written to a
--                host that does not answer instead of failing where a person
--                would see it.
--   email-sender the welcome email's "View Exclusive Listings" button pointed at
--                https://sierra-estates.vercel.app/landing, which is dead. A
--                customer receiving that email clicked a button that went
--                nowhere.
--
-- 012 is already applied in production, so it is not edited: this migration
-- replaces the two stored script bodies instead. It is idempotent - each UPDATE
-- matches only rows that still contain the dead string, so re-running it is a
-- no-op.

-- 1. The fallback becomes a fail-fast. A missing variable should stop the
--    workflow where a person sees it, not send writes at a host that is gone.
UPDATE public.workflows
SET script = replace(
      script,
      'const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || ''https://gaxfqcietzoonlmatiot.supabase.co'';',
      'const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;' || chr(10) ||
      'if (!SUPABASE_URL) {' || chr(10) ||
      '  console.error(''❌ Missing NEXT_PUBLIC_SUPABASE_URL. Refusing to guess a project.'');' || chr(10) ||
      '  process.exit(1);' || chr(10) ||
      '}'
    ),
    updated_at = now()
WHERE slug = 'unit-adder'
  AND script LIKE '%gaxfqcietzoonlmatiot%';

-- 2. Any remaining mention of the dead project in that workflow's body, so the
--    next reader does not copy it back in.
UPDATE public.workflows
SET script = replace(script, 'https://gaxfqcietzoonlmatiot.supabase.co', 'https://tyubilswpgmyjiaiyogh.supabase.co'),
    updated_at = now()
WHERE slug = 'unit-adder'
  AND script LIKE '%gaxfqcietzoonlmatiot%';

-- 3. The welcome email's dead button. It goes to the live catalogue, which is
--    where "View Exclusive Listings" was always meant to lead.
UPDATE public.workflows
SET script = replace(script, 'https://sierra-estates.vercel.app/landing', 'https://sierra-estates.net/properties'),
    updated_at = now()
WHERE slug = 'email-sender'
  AND script LIKE '%sierra-estates.vercel.app%';

-- Report what is left, so a re-run is visible in the deploy log rather than
-- silent.
DO $$
DECLARE
  remaining INT;
BEGIN
  SELECT count(*) INTO remaining
  FROM public.workflows
  WHERE script LIKE '%gaxfqcietzoonlmatiot%'
     OR script LIKE '%sierra-estates.vercel.app%';
  RAISE NOTICE 'workflow scripts still naming a dead project or link: %', remaining;
END $$;
