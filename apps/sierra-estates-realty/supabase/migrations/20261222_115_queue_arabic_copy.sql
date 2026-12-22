-- ═══════════════════════════════════════════════════════════════════════════
-- 115 — every row carries its own Arabic, so a board in Arabic is in Arabic.
--
-- WHY (2026-12-22, the owner's own rule at 16:44). A page comes in one language:
-- whoever opens it gets their language, and the page does not mix. The queue board
-- opens in Arabic and the chrome says طابور الشغل, but every row was written by an
-- agent in English — "Pay scheme decided, so the job posts can go out" sitting under
-- an Arabic heading. The board was breaking his rule by showing his own work list
-- half in a language he did not ask for.
--
-- The house pattern for this is already in the database: title_ar, description_ar,
-- name_ar on the tables that hold copy. This is the same pattern on work_queue, so
-- the row carries both and the board picks — no translating at read time, no second
-- source of truth for what a row says.
--
-- Identifiers are not copy. A job's name (cron:sync-listings) stays as it is in both
-- languages, and the gap view below only asks for Arabic on a title that is prose
-- (it contains a space).
--
-- Additive: three nullable columns, one function, one view. No row is rewritten and
-- nothing that reads the table today changes.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.work_queue
  ADD COLUMN IF NOT EXISTS title_ar        text,
  ADD COLUMN IF NOT EXISTS next_action_ar  text,
  ADD COLUMN IF NOT EXISTS stop_note_ar    text;

COMMENT ON COLUMN public.work_queue.title_ar IS
  'The row title in Arabic, written by whoever wrote the row (or filled by the copy backfill). The board shows this when it is in Arabic and falls back to title, visibly, when it is missing.';
COMMENT ON COLUMN public.work_queue.next_action_ar IS
  'next_action in Arabic. Same rule as title_ar.';
COMMENT ON COLUMN public.work_queue.stop_note_ar IS
  'stop_note in Arabic: the sentence a person reads on the board when a row is stopped. Same rule as title_ar.';

-- ───────────────────────────────────────────────────────────────────────────
-- One writer for the three fields. NULL or blank means "leave what is there",
-- so a caller can fill one field without clearing the other two.
-- ───────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.work_queue_set_arabic(
  p_id             uuid,
  p_title_ar       text DEFAULT NULL,
  p_next_action_ar text DEFAULT NULL,
  p_stop_note_ar   text DEFAULT NULL
)
RETURNS public.work_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.work_queue;
BEGIN
  UPDATE public.work_queue
     SET title_ar       = COALESCE(NULLIF(btrim(p_title_ar), ''), title_ar),
         next_action_ar = COALESCE(NULLIF(btrim(p_next_action_ar), ''), next_action_ar),
         stop_note_ar   = COALESCE(NULLIF(btrim(p_stop_note_ar), ''), stop_note_ar),
         updated_at     = now()
   WHERE id = p_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'work_queue_set_arabic: no item %', p_id;
  END IF;
  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION public.work_queue_set_arabic(uuid, text, text, text) IS
  'Write the Arabic copy of a row. Blank means leave it alone. Used by the writers and by the copy backfill, so there is one way the Arabic gets on a row.';

GRANT EXECUTE ON FUNCTION public.work_queue_set_arabic(uuid, text, text, text) TO service_role;

-- ───────────────────────────────────────────────────────────────────────────
-- The gap, as a view, so it can be counted instead of assumed. A board that is
-- in Arabic with English rows is a defect, and a defect needs a number.
-- ───────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.work_queue_copy_gap AS
SELECT
  q.id,
  q.source,
  q.source_ref,
  q.status,
  q.title,
  q.title_ar,
  q.next_action,
  q.next_action_ar,
  q.stop_note,
  q.stop_note_ar,
  -- A title is prose when it contains a space; job names (cron:sync-listings)
  -- are identifiers and read the same in both languages.
  (q.title_ar IS NULL AND q.title ~ '\s')                            AS title_missing,
  (q.next_action IS NOT NULL AND q.next_action_ar IS NULL)           AS next_action_missing,
  (q.stop_note   IS NOT NULL AND q.stop_note_ar   IS NULL)           AS stop_note_missing
FROM public.work_queue q
WHERE (q.title_ar IS NULL AND q.title ~ '\s')
   OR (q.next_action IS NOT NULL AND q.next_action_ar IS NULL)
   OR (q.stop_note   IS NOT NULL AND q.stop_note_ar   IS NULL);

COMMENT ON VIEW public.work_queue_copy_gap IS
  'Rows that carry prose but no Arabic for it. The board is Arabic-first, so every row in here is a row that would show the owner English. Empty is the goal; the copy backfill drains it.';

GRANT SELECT ON public.work_queue_copy_gap TO service_role;
