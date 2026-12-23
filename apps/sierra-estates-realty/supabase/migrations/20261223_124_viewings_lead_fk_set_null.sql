-- ═══════════════════════════════════════════════════════════════════════════
-- 124 — a viewing outlives the lead it was booked for.
--
-- WHY (2026-12-23, 05:00 EET). Tonight a cleanup deleted 52 leads that were
-- harness test traffic. Each of them took its appointments with it, because
-- public.viewings.lead_id is `references public.leads(id) on delete cascade`
-- (schema.sql line 801). Nine viewing rows died that way. They were test rows,
-- so nothing was lost this time, but the mechanism does not care whether the
-- lead is a probe or a client: delete a lead with a real appointment booked and
-- the record that the appointment happened disappears with it.
--
-- The appointment is the scarce record. A lead is reconstructible from a phone
-- number; a completed inspection, the date it happened and who walked the unit
-- are not reconstructible from anything. So the child keeps the row and loses
-- only the pointer: `on delete set null`.
--
-- What the orphan still carries, which is why reattaching is possible at all:
-- visitor_name, visitor_phone, scheduled_at, property_code, unit_id,
-- portfolio_id, status, notes, created_at. Reattaching is a lookup by phone,
-- not a reconstruction.
--
-- What this does NOT fix: public.followups.lead_id is also `on delete cascade`
-- (schema.sql line 908), and 3,300 followup rows died the same way tonight. A
-- followup with no lead is a reminder with no subject, so SET NULL is the wrong
-- answer there; that table needs soft delete on leads or RESTRICT, and it is a
-- separate decision, deliberately not taken in this migration.
--
-- Foreign key behaviour only; no row is touched.
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  c RECORD;
BEGIN
  -- Drop the current lead FK only when it does not already say SET NULL
  -- ('n' in pg_constraint.confdeltype; 'c' is cascade, 'a' no action,
  -- 'r' restrict, 'd' set default).
  FOR c IN
    SELECT conname, confdeltype
      FROM pg_constraint
     WHERE conrelid = 'public.viewings'::regclass
       AND contype = 'f'
       AND confrelid = 'public.leads'::regclass
  LOOP
    IF c.confdeltype <> 'n' THEN
      EXECUTE format('ALTER TABLE public.viewings DROP CONSTRAINT %I', c.conname);
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.viewings'::regclass
       AND conname = 'viewings_lead_id_fkey'
  ) THEN
    ALTER TABLE public.viewings
      ADD CONSTRAINT viewings_lead_id_fkey
      FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE SET NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.viewings.lead_id IS
  'The lead this viewing was booked for. NULL means the lead was deleted after '
  'the appointment was recorded (migration 124, ON DELETE SET NULL): the viewing '
  'is kept because the appointment is the record that cannot be rebuilt. Reattach '
  'by visitor_phone, not by inventing a lead.';

-- The orphans, with what is needed to reattach them. Read-only, no side effects.
CREATE OR REPLACE VIEW public.viewings_orphaned AS
SELECT
  v.id,
  v.scheduled_at,
  v.status,
  v.visitor_name,
  v.visitor_phone,
  v.property_code,
  v.unit_id,
  v.portfolio_id,
  v.notes,
  v.created_at,
  v.updated_at
FROM public.viewings v
WHERE v.lead_id IS NULL
ORDER BY v.scheduled_at DESC NULLS LAST;

COMMENT ON VIEW public.viewings_orphaned IS
  'Viewings whose lead was deleted. Kept, not orphaned by accident: reattach by '
  'visitor_phone or record the appointment against the property instead.';
