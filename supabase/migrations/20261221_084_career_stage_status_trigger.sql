-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_084 — THE STAGE TRIGGER MADE EVERY ROW UNWRITABLE
--
-- Found while archiving two TEST rows (2026-12-21). `trg_career_stage_sync`
-- copies `stage` into `status` on every UPDATE, verbatim, and the two columns
-- do not share a vocabulary:
--
--   stage  in 'New', 'Screening', 'Interview', 'Offer', 'Hired', 'Rejected'
--   status in 'new', 'pending_review', 'reviewed', 'hired', 'rejected'
--
-- So the first UPDATE to any row with a stage set wrote status = 'New', which
-- `career_applications_status_check` rejects. The effect was not a bad value:
-- no applicant row could be updated at all - a status change, an archive, an
-- onboarding - and the error named a constraint on a column the caller never
-- touched.
--
-- The fix is a mapping, not a lower-case: the vocabularies mean different
-- things ('Screening' is 'pending_review', 'Interview' and 'Offer' are both
-- 'reviewed'). A stage the map does not know leaves status alone. Idempotent.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.sync_career_stage_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.stage IS NOT NULL THEN
    NEW.status := CASE lower(btrim(NEW.stage))
      WHEN 'new'       THEN 'new'
      WHEN 'screening' THEN 'pending_review'
      WHEN 'interview' THEN 'reviewed'
      WHEN 'offer'     THEN 'reviewed'
      WHEN 'hired'     THEN 'hired'
      WHEN 'rejected'  THEN 'rejected'
      -- A stage the map does not know keeps the status the row already had.
      ELSE coalesce(NEW.status, OLD.status)
    END;
  END IF;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.sync_career_stage_status() IS
  'Maps the stage label onto a status on UPDATE (2026-12-21). It used to copy the label verbatim, which violated career_applications_status_check and made every applicant row unwritable.';
