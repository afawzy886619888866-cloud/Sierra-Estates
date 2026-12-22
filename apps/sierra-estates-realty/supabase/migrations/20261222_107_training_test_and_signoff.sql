-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222_107 — THE TEST AND THE SIGN-OFF
--
-- The cycle could record that a module was watched. It could not record the
-- thing the hiring pack actually promises: «14 وحدة، واختبار قبل أول عميل» —
-- and that nobody talks to a client before it. Without a test and a named
-- sign-off, "done" was a tick someone gave themselves.
--
-- Additive: five nullable columns on training_trainees. No row is rewritten.
--   test_score    what the practical test scored, 0-100
--   test_passed   whether it was a pass, so a low score cannot read as cleared
--   test_taken_at when it was taken
--   cleared_by    who signed the person off to speak to clients
--   cleared_at    when they did
--
-- The rule the columns exist for: a trainee is cleared only when test_passed is
-- true AND cleared_by is not empty. The admin shows that as one badge and the
-- API refuses to set one without the other.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.training_trainees
  add column if not exists test_score    integer check (test_score is null or (test_score >= 0 and test_score <= 100)),
  add column if not exists test_passed   boolean,
  add column if not exists test_taken_at timestamptz,
  add column if not exists cleared_by    text,
  add column if not exists cleared_at    timestamptz;

comment on column public.training_trainees.test_passed is
  'Pass or fail of the practical test. A score alone is not a pass: the admin reads this column, not the number.';
comment on column public.training_trainees.cleared_by is
  'The person who signed the trainee off to speak to a client. Empty means not cleared, whatever the test scored.';

-- Taken out of order is allowed and recorded, never silently corrected.
-- A returning hire can skip a module; the file then says the module was taken
-- before its prerequisites rather than pretending the order was followed.
alter table public.training_progress
  add column if not exists out_of_order boolean not null default false;

comment on column public.training_progress.out_of_order is
  'True when this module was marked done before the modules its prerequisite_codes name. Order is guidance, not a gate (decided 2026-12-22), so the tick is allowed and the fact is kept.';
