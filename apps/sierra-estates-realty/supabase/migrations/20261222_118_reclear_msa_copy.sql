-- ═══════════════════════════════════════════════════════════════════════════
-- 118 — the rows that came back in Modern Standard Arabic go back through again.
--
-- WHY (2026-12-22, 23:43 EET). The register rule caught «المراحل البشرية» and the
-- batch was redone under it, but a second look at the finished board found the same
-- fault wearing different clothes: «بلاغ بغل في أداة الـ Sheets للـ team، بموافقته»
-- and «الشخص يجب أن ينسخ هذه المسودة إلى نظام تتبع الأخطاء». That is a form, not a
-- person talking, and the owner stops reading at the same place he stopped before.
--
-- The prompt now names the MSA tells it may not use (يجب أن, يتم, الشخص, ينسخ,
-- الخاص بالفريق) with the sentence each one replaces. A prompt only governs what comes
-- after it, so the rows carrying those tells are cleared and translated again under
-- the stricter rule. Rows that already read like him are untouched: this is a filter
-- on the fault, not a second blanket wipe.
--
-- Only the three copy columns are cleared. Titles, reasons, evidence, status and the
-- English every row came from are left alone.
-- ═══════════════════════════════════════════════════════════════════════════

UPDATE public.work_queue
   SET title_ar       = CASE WHEN title_ar       ~* '(يجب أن|يجب علي|يتم |الشخص|بموافقته|الخاص بالفريق|ينسخ)' THEN NULL ELSE title_ar END,
       next_action_ar = CASE WHEN next_action_ar ~* '(يجب أن|يجب علي|يتم |الشخص|بموافقته|الخاص بالفريق|ينسخ)' THEN NULL ELSE next_action_ar END,
       stop_note_ar   = CASE WHEN stop_note_ar   ~* '(يجب أن|يجب علي|يتم |الشخص|بموافقته|الخاص بالفريق|ينسخ)' THEN NULL ELSE stop_note_ar END,
       updated_at     = now()
 WHERE coalesce(title_ar, '')       ~* '(يجب أن|يجب علي|يتم |الشخص|بموافقته|الخاص بالفريق|ينسخ)'
    OR coalesce(next_action_ar, '') ~* '(يجب أن|يجب علي|يتم |الشخص|بموافقته|الخاص بالفريق|ينسخ)'
    OR coalesce(stop_note_ar, '')   ~* '(يجب أن|يجب علي|يتم |الشخص|بموافقته|الخاص بالفريق|ينسخ)';

COMMENT ON VIEW public.work_queue_copy_gap IS
  'Rows that carry prose but no Arabic for it. The board is Arabic-first, so every row in here is a row that would show the owner English. Empty is the goal; the copy backfill drains it. Migration 118 also clears rows whose Arabic came back in Modern Standard Arabic, so the gap view is the queue for re-translation as well as first translation.';
