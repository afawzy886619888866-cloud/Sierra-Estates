-- ═══════════════════════════════════════════════════════════════════════════
-- 120 — a row already written in Arabic is not a row that needs translating.
--
-- WHY (2026-12-23, 00:58 EET, seen on the board after 119). The gap view asked for
-- Arabic whenever the source had a space and a Latin letter and the two columns
-- matched. Five rows are written in Arabic to begin with and carry Latin words inside
-- them — «PR #462 والـmerge queue», «قاعدة في الـbrain: أي بوت فاضي بتوكن مجاني»,
-- «إعلانات Property Finder بمستوى المنافسين» — so they were counted as missing Arabic
-- forever: the model returned them unchanged, the writer dropped the copy (as 119 now
-- demands), and the row went straight back into the gap. A count that can never reach
-- zero is not a measure of anything, and it printed "5 صف لسه بالإنجليزي" in the board
-- footer over five rows that were already Arabic.
--
-- The test is the source's own script, not its punctuation: a row needs Arabic when it
-- has no Arabic letters at all. Rows that mix the two are already what the board
-- shows, and asking for a second Arabic version of them is the count lying in the
-- other direction.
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
  -- The Arabic block is spelled as its own characters, [ء-ي], not as a
  -- \u escape: PostgreSQL's regex engine does not promise \uXXXX, and a pattern that
  -- silently matches nothing would put every row in the gap. The TypeScript side uses
  -- the wider /[\u0600-\u06FF]/ - the two agree on every letter this board writes.
  -- One rule, written once per column: a field needs Arabic when its source has no
  -- Arabic letters at all. That covers both ways a row can be a gap - nothing written
  -- yet (NULL), and the source sentence handed back unchanged (119) - and it leaves
  -- alone the rows he writes himself, Arabic with Latin words inside them (120).
  (q.title !~ '[ء-ي]'
     AND (q.title_ar IS NULL OR btrim(q.title_ar) = btrim(q.title)))                        AS title_missing,
  (q.next_action IS NOT NULL
     AND q.next_action !~ '[ء-ي]'
     AND (q.next_action_ar IS NULL OR btrim(q.next_action_ar) = btrim(q.next_action)))     AS next_action_missing,
  (q.stop_note IS NOT NULL
     AND q.stop_note !~ '[ء-ي]'
     AND (q.stop_note_ar IS NULL OR btrim(q.stop_note_ar) = btrim(q.stop_note)))           AS stop_note_missing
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
  'Rows that carry English prose and no Arabic for it — including Arabic that is just the source sentence copied back (119), and excluding rows already written in Arabic that happen to contain Latin words (120). The board is Arabic-first, so every row in here would show the owner English. Empty is the goal.';
