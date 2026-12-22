-- ═══════════════════════════════════════════════════════════════════════════
-- 119 — a translation that is the source sentence is not a translation.
--
-- WHY (2026-12-23, 00:16 EET, found by reading the board rather than the count). The
-- copy backfill reported copyGap 0 while three rows still showed English on the
-- Arabic board: «Automation blockers: two fixed, two waiting on his yes», «Video cut
-- on the Instagram reel audio», «Env files filled, tunnel up, sheet sync running
-- again». The model had returned the input unchanged, the writer stored it, and the
-- gap view counted the row as done because the column was no longer empty. A green
-- count over English text is the same failure as a green tick over a draft.
--
-- Two changes, and they have to go together:
--   1. the gap view now counts Arabic that equals the source as missing, so the row
--      stays in the queue for the next attempt;
--   2. the rows already written that way are cleared, so this deploy does not leave
--      them looking finished.
--
-- An Arabic title that equals its source is NOT touched: many rows were written in
-- Arabic to begin with, and there the two columns matching is correct. The test is
-- whether the source has Latin prose in it (a space and a Latin letter).
-- ═══════════════════════════════════════════════════════════════════════════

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
  (q.title_ar IS NULL
     OR (q.title ~ '[A-Za-z]' AND q.title ~ '\s' AND btrim(q.title_ar) = btrim(q.title)))     AS title_missing,
  (q.next_action IS NOT NULL
     AND (q.next_action_ar IS NULL
          OR (q.next_action ~ '[A-Za-z]' AND q.next_action ~ '\s'
              AND btrim(q.next_action_ar) = btrim(q.next_action))))                              AS next_action_missing,
  (q.stop_note IS NOT NULL
     AND (q.stop_note_ar IS NULL
          OR (q.stop_note ~ '[A-Za-z]' AND q.stop_note ~ '\s'
              AND btrim(q.stop_note_ar) = btrim(q.stop_note))))                                  AS stop_note_missing
FROM public.work_queue q
WHERE (q.title_ar IS NULL
        OR (q.title ~ '[A-Za-z]' AND q.title ~ '\s' AND btrim(q.title_ar) = btrim(q.title)))
   OR (q.next_action IS NOT NULL
        AND (q.next_action_ar IS NULL
             OR (q.next_action ~ '[A-Za-z]' AND q.next_action ~ '\s'
                 AND btrim(q.next_action_ar) = btrim(q.next_action))))
   OR (q.stop_note IS NOT NULL
        AND (q.stop_note_ar IS NULL
             OR (q.stop_note ~ '[A-Za-z]' AND q.stop_note ~ '\s'
                 AND btrim(q.stop_note_ar) = btrim(q.stop_note))));

COMMENT ON VIEW public.work_queue_copy_gap IS
  'Rows that carry prose but no Arabic for it — including Arabic that is just the source sentence copied back (migration 119). The board is Arabic-first, so every row in here is a row that would show the owner English. Empty is the goal; the copy backfill drains it.';

-- Clear the copies that are the source sentence, so they are retried.
--
-- Every column carries the same Latin-prose test as the view. A row whose source is
-- already Arabic has nothing to translate, so its copy equalling the source is the
-- correct answer: clearing it would put the row in the gap for ever, because every
-- retry produces the same equal string.
UPDATE public.work_queue
   SET title_ar       = CASE WHEN title_ar IS NOT NULL AND title ~ '[A-Za-z]' AND title ~ '\s'
                                  AND btrim(title_ar) = btrim(title) THEN NULL ELSE title_ar END,
       next_action_ar = CASE WHEN next_action_ar IS NOT NULL
                                  AND next_action ~ '[A-Za-z]' AND next_action ~ '\s'
                                  AND btrim(next_action_ar) = btrim(next_action) THEN NULL ELSE next_action_ar END,
       stop_note_ar   = CASE WHEN stop_note_ar IS NOT NULL
                                  AND stop_note ~ '[A-Za-z]' AND stop_note ~ '\s'
                                  AND btrim(stop_note_ar) = btrim(stop_note) THEN NULL ELSE stop_note_ar END,
       updated_at     = now()
 WHERE (title_ar IS NOT NULL AND title ~ '[A-Za-z]' AND title ~ '\s' AND btrim(title_ar) = btrim(title))
    OR (next_action_ar IS NOT NULL AND next_action ~ '[A-Za-z]' AND next_action ~ '\s'
        AND btrim(next_action_ar) = btrim(next_action))
    OR (stop_note_ar IS NOT NULL AND stop_note ~ '[A-Za-z]' AND stop_note ~ '\s'
        AND btrim(stop_note_ar) = btrim(stop_note));
