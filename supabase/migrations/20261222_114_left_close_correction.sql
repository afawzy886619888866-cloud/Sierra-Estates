-- ═══════════════════════════════════════════════════════════════════════════
-- 114 — the rows already closed green on a draft go back to waiting.
--
-- WHY (2026-12-22, the first evening the executor ran). The executor closed
-- sync-listings as `done` at 15:16:04Z with evidence that begins "DID: Drafted the
-- code fix ...". No code was changed anywhere — the worker has no tools — and its
-- own answer ended "LEFT: A person must verify ... as I cannot change records in
-- another system." A green tick over work that did not happen is the failure this
-- queue exists to prevent, and the queue produced one on its first outing.
--
-- The code fix (same change set) makes the answer's LEFT line decide the close:
-- "nothing" closes, anything else waits on a person with that sentence as the
-- reason. That rule only governs rows closed from now on. This migration corrects
-- the rows already on the board, using the same rule and the same words, so the
-- board a person is shown is a picture of what actually happened.
--
-- Scope: rows whose evidence is in the executor's own DID/EVIDENCE/LEFT shape and
-- whose LEFT line says something is left. It re-closes them as
-- waiting + needs_ahmed_decision, keeps the full answer as evidence, and puts the
-- LEFT sentence where the board reads the reason. closed_at is cleared, because a
-- waiting row has not closed.
--
-- Idempotent: a corrected row is `waiting` and no longer matches. Re-runnable.
-- Nothing is dropped, no schema changes.
-- ═══════════════════════════════════════════════════════════════════════════

WITH candidate AS (
  SELECT
    id,
    btrim(substring(evidence from '(?in)^LEFT:[ \t]*([^\r\n]*)')) AS left_text
  FROM public.work_queue
  WHERE status = 'done'
    AND evidence ~* '(?in)^DID:[ \t]*\S'
    AND evidence ~* '(?in)^LEFT:[ \t]*\S'
),
to_reopen AS (
  SELECT id, left_text
  FROM candidate
  WHERE left_text <> ''
    -- the same "nothing is left" reading the executor now applies
    AND left_text !~* '^(nothing|none|n/a|لا شيء|ولا حاجة|مفيش|لا)\y'
)
UPDATE public.work_queue q
   SET status       = 'waiting',
       stop_reason  = 'needs_ahmed_decision',
       stop_note    = left(q2.left_text, 900),
       waiting_on   = 'Ahmed',
       closed_at    = NULL,
       updated_at   = now()
  FROM to_reopen q2
 WHERE q.id = q2.id;

COMMENT ON TABLE public.work_queue IS
  'One row per piece of work. Bots pull from here with work_queue_claim(); every row that is not queued or claimed carries a written stop_reason and stop_note. Added 2026-12-22 (migration 098). Migration 114 re-closed the rows finished before the LEFT rule, where an answer that left work for a person had been marked done.';
