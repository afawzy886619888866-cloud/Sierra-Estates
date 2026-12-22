-- ============================================================================
-- Migration 111 — THE APPLICANT'S PERSONAL PHOTO, BESIDE THE CV
-- ============================================================================
-- Owner order of 2026-12-22 03:31: the CV is optional, and a personal photo is
-- added alongside it, also optional — either one alone is enough to apply.
--
-- The upload already works: the Server Action stores the file in the
-- career-applications bucket under photo/ and the public URL is written into
-- the free-text answer block. What was missing was a column, so the link never
-- reached /admin/applicants and the person reviewing applications could not see
-- the photo at all.
--
-- Additive and idempotent: one nullable column, and the `applicants` view
-- re-created with the same columns plus the new one at the end (Postgres allows
-- appending to a view this way and it keeps the existing grants and owner).
-- Nullable on purpose: most applications carry neither file, and no row is
-- backfilled with an invented link (§21).
-- ============================================================================

ALTER TABLE public.career_applications
  ADD COLUMN IF NOT EXISTS photo_url TEXT;

COMMENT ON COLUMN public.career_applications.photo_url IS
  'Public URL of the optional personal photo the applicant uploaded (career-applications bucket, photo/ prefix). Null when none was sent; either the CV or the photo is enough to apply.';

-- The console reads through the `applicants` view, so the view has to carry the
-- column too, or a photo that exists is invisible where hiring looks.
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
    archived,
    photo_url
   FROM public.career_applications;
