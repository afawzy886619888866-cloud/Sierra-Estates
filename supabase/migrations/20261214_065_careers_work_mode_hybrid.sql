-- The careers form offers roles whose work mode is Hybrid (see
-- apps/sierra-estates-realty/lib/site/career-roles.ts), but this column's check
-- only allowed Online and In-Office. Every application for a Hybrid role failed
-- its insert, so the form answered "We could not submit your application right
-- now" and nothing was saved.
--
-- Widen the allowed set instead of falsifying the value. Idempotent.

ALTER TABLE public.career_applications
  DROP CONSTRAINT IF EXISTS career_applications_work_mode_check;

ALTER TABLE public.career_applications
  ADD CONSTRAINT career_applications_work_mode_check
  CHECK (
    work_mode IS NULL
    OR work_mode = ANY (ARRAY['Online'::text, 'In-Office'::text, 'Hybrid'::text, 'Flexible'::text])
  );
