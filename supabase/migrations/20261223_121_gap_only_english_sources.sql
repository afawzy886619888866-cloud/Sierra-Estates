-- ═══════════════════════════════════════════════════════════════════════════
-- 121 — the gap asks only about fields that are still English.
--
-- WHY (2026-12-23, 01:33 EET, on the live board). Migration 120 was meant to stop
-- counting rows that are already Arabic, but it kept `title_ar IS NULL` as a reason to
-- complain, so any row written in Arabic with an empty Arabic column was still counted.
-- The board footer said «11 صف لسه بالإنجليزي» over rows that read Arabic, and two of
-- them had been sitting in the gap for three fires with no way out: the model was handed
-- a half-Arabic row, answered with the Arabic title unchanged, 119 dropped that as a copy,
-- and the row came straight back.
--
-- The predicate is now one sentence, in one place: a field is missing Arabic when its
-- source has no Arabic letters at all and the Arabic column is either empty or a copy of
-- that source. The writer (fieldsToTranslate in lib/queue-copy.ts) uses the same test, so
-- the counter and the worker cannot disagree about what is left.
--
-- Redefinition only; no row is touched.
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
  (q.title !~ '[ء-ي]'
     AND (q.title_ar IS NULL OR btrim(q.title_ar) = btrim(q.title)))                        AS title_missing,
  (q.next_action IS NOT NULL
     AND q.next_action !~ '[ء-ي]'
     AND (q.next_action_ar IS NULL OR btrim(q.next_action_ar) = btrim(q.next_action)))       AS next_action_missing,
  (q.stop_note IS NOT NULL
     AND q.stop_note !~ '[ء-ي]'
     AND (q.stop_note_ar IS NULL OR btrim(q.stop_note_ar) = btrim(q.stop_note)))             AS stop_note_missing
FROM public.work_queue q
WHERE (q.title !~ '[ء-ي]'
        AND (q.title_ar IS NULL OR btrim(q.title_ar) = btrim(q.title)))
   OR (q.next_action IS NOT NULL
        AND q.next_action !~ '[ء-ي]'
        AND (q.next_action_ar IS NULL OR btrim(q.next_action_ar) = btrim(q.next_action)))
   OR (q.stop_note IS NOT NULL
        AND q.stop_note !~ '[ء-ي]'
        AND (q.stop_note_ar IS NULL OR btrim(q.stop_note_ar) = btrim(q.stop_note)));

COMMENT ON VIEW public.work_queue_copy_gap IS
  'Fields that are still English and have no Arabic of their own: the source has no Arabic letters and the Arabic column is empty or a copy of it. Same test as fieldsToTranslate() in lib/queue-copy.ts, so the count and the worker agree. Empty is the goal.';
