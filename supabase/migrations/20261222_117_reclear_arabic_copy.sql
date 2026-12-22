-- ═══════════════════════════════════════════════════════════════════════════
-- 117 — the first batch of Arabic goes back through the new register rule.
--
-- WHY (2026-12-22, 20:04 EET). The first eight rows the copy backfill translated
-- included «الـ8 مراحل البشرية» — "the 8 human stages" rendered word for word. In
-- Arabic that phrase means nothing; a reader stops at it and assumes the rest of the
-- board is machine text. The prompt now carries the test that catches it (a rendering
-- that only makes sense once you translate it back to English is wrong) and the
-- example that taught it.
--
-- A prompt change only governs rows translated after it. The eight already on the
-- board were written under the weaker rule, and one of them is visibly bad. Patching
-- that one sentence by hand would leave the other seven judged by a rule nobody can
-- see, so the batch is cleared and translated again — same rule for every row on the
-- board, and the backfill refills them within the hour.
--
-- Scope: only the Arabic copy. Titles, reasons, evidence, status and every other
-- column are untouched. Nothing is deleted; the English the rows came from is still
-- on the row.
-- ═══════════════════════════════════════════════════════════════════════════

UPDATE public.work_queue
   SET title_ar       = NULL,
       next_action_ar = NULL,
       stop_note_ar   = NULL,
       updated_at     = now()
 WHERE title_ar IS NOT NULL
    OR next_action_ar IS NOT NULL
    OR stop_note_ar IS NOT NULL;

COMMENT ON COLUMN public.work_queue.title_ar IS
  'The row title in Arabic, written by whoever wrote the row (or filled by the copy backfill). The board shows this when it is in Arabic and falls back to title, visibly, when it is missing. Cleared once by migration 117 so the first batch could be redone under the register rule that replaced literal rendering.';
