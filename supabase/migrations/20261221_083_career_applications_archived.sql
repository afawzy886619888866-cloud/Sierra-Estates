-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_083 — ARCHIVE, DO NOT DELETE
--
-- Why (2026-12-21): the standing rule on this database is that test and junk
-- rows are archived, never deleted — a real lead was destroyed once by an agent
-- testing DELETE. The rule had nowhere to live on career_applications, so the
-- two TEST rows written while proving the careers alert chain could only be
-- left in the table or deleted, and deleting is not an option.
--
-- Additive and idempotent: one nullable-safe boolean with a default, so every
-- existing row is "not archived" and no reader has to change to keep working.
-- The admin console reads through the `applicants` view, so the view carries the
-- column too; without it a filter is impossible and the rule cannot be applied
-- where the console looks.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.career_applications
  ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.career_applications.archived IS
  'True for rows kept out of the hiring funnel: test rows, duplicates, junk. Archive rather than delete (2026-12-21). The applicants view exposes it and the admin console filters on it.';

-- Partial: the funnel reads the live rows, and the archived ones are the small
-- minority, so the index only has to cover what is archived.
CREATE INDEX IF NOT EXISTS career_applications_archived_idx
  ON public.career_applications (created_at DESC)
  WHERE archived;

-- The view is a straight projection; replace it with the same columns plus the
-- new one at the end (Postgres allows adding columns to a view this way, and it
-- keeps the existing grants and owner).
CREATE OR REPLACE VIEW public.applicants AS
 SELECT id,
    name,
    phone,
    email,
    "position",
    experience,
    has_vehicle,
    biggest_achievements,
    expected_salary,
    message,
    real_estate_knowledge,
    availability,
    source,
    status,
    created_at,
    updated_at,
    cv_url,
    archived
   FROM public.career_applications;
