-- ops/phone/queue-phone-normalize.sql — OPT-IN, NOT APPLIED.
--
-- Two steps, in this order. Run them by hand, read the count first, and only
-- then decide. Nothing here runs automatically and nothing here is a migration:
-- this is the backfill that lets migration 20261230_161's CHECK be validated.
--
-- The normalisation below is the same rule as workflows/lib/phone-utils.js,
-- written in SQL: Arabic-Indic digits, strip non-digits, 0020→20, 20201→201,
-- 2201→201, 2001→201, 01…(11)→201…, 1[0125]…(10)→201…, accept 201[0125]+8 only.

-- ── STEP 1: COUNT. Changes nothing. ───────────────────────────────────────
WITH d AS (
  SELECT id,
         regexp_replace(
           translate(COALESCE(recipient_phone, ''),
                     '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
                     '01234567890123456789'),
           '[^0-9]', '', 'g') AS raw_digits
  FROM public.whatsapp_queue
  WHERE status IN ('pending', 'queued')
), n AS (
  SELECT id, raw_digits,
         CASE
           WHEN raw_digits LIKE '0020%' THEN substr(raw_digits, 3)
           ELSE raw_digits
         END AS d0
  FROM d
), fixed AS (
  SELECT id, raw_digits,
         CASE
           WHEN d0 ~ '^20201[0125][0-9]{8}$' THEN substr(d0, 3)
           WHEN d0 ~ '^2201[0125][0-9]{8}$'  THEN substr(d0, 2)
           WHEN d0 ~ '^2001[0125][0-9]{8}$'  THEN '20' || substr(d0, 4)
           WHEN d0 ~ '^01[0125][0-9]{8}$'    THEN '20' || substr(d0, 2)
           WHEN d0 ~ '^1[0125][0-9]{8}$'     THEN '20' || d0
           ELSE d0
         END AS e164
  FROM n
)
SELECT
  count(*)                                                          AS pending_or_queued,
  count(*) FILTER (WHERE raw_digits = '')                           AS no_digits,
  count(*) FILTER (WHERE e164 ~ '^201[0125][0-9]{8}$')              AS fixable_by_the_rule,
  count(*) FILTER (WHERE raw_digits <> ''
                     AND e164 !~ '^201[0125][0-9]{8}$')             AS must_go_to_review
FROM fixed;

-- ── STEP 2: WHAT WOULD MOVE TO REVIEW, BY REASON (still changes nothing) ──
WITH d AS (
  SELECT id, status,
         regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g') AS raw_digits
  FROM public.whatsapp_queue
  WHERE status IN ('pending', 'queued')
)
SELECT
  CASE
    WHEN raw_digits = ''                       THEN 'no_digits'
    WHEN length(raw_digits) < 10               THEN 'too_short'
    WHEN length(raw_digits) > 12               THEN 'too_long_or_lid'
    WHEN raw_digits LIKE '20%'                 THEN 'egypt_not_a_mobile'
    ELSE 'not_an_egyptian_mobile'
  END AS reason,
  count(*)
FROM d
WHERE raw_digits !~ '^201[0125][0-9]{8}$'
  AND NOT (raw_digits ~ '^01[0125][0-9]{8}$')
  AND NOT (raw_digits ~ '^1[0125][0-9]{8}$')
  AND NOT (raw_digits ~ '^00201[0125][0-9]{8}$')
  AND NOT (raw_digits ~ '^20201[0125][0-9]{8}$')
  AND NOT (raw_digits ~ '^2201[0125][0-9]{8}$')
  AND NOT (raw_digits ~ '^2001[0125][0-9]{8}$')
GROUP BY 1
ORDER BY 2 DESC;

-- ── STEP 3: WRITE (commented out on purpose — say the count out loud first) ─
-- 3a. Rows the rule can fix: store the canonical number.
-- WITH d AS (
--   SELECT id, regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g') AS raw_digits
--   FROM public.whatsapp_queue WHERE status IN ('pending', 'queued')
-- ), n AS (
--   SELECT id, CASE WHEN raw_digits LIKE '0020%' THEN substr(raw_digits, 3) ELSE raw_digits END AS d0
--   FROM d
-- ), fixed AS (
--   SELECT id,
--          CASE
--            WHEN d0 ~ '^20201[0125][0-9]{8}$' THEN substr(d0, 3)
--            WHEN d0 ~ '^2201[0125][0-9]{8}$'  THEN substr(d0, 2)
--            WHEN d0 ~ '^2001[0125][0-9]{8}$'  THEN '20' || substr(d0, 4)
--            WHEN d0 ~ '^01[0125][0-9]{8}$'    THEN '20' || substr(d0, 2)
--            WHEN d0 ~ '^1[0125][0-9]{8}$'     THEN '20' || d0
--            ELSE d0
--          END AS e164
--   FROM n
-- )
-- UPDATE public.whatsapp_queue q
-- SET recipient_phone = f.e164,
--     error_message = COALESCE(q.error_message, '') || ' [phone normalised by ops/phone backfill]',
--     updated_at = NOW()
-- FROM fixed f
-- WHERE q.id = f.id
--   AND f.e164 ~ '^201[0125][0-9]{8}$'
--   AND q.recipient_phone IS DISTINCT FROM f.e164;
--
-- 3b. Rows the rule cannot fix: they go to review, they are not deleted.
-- UPDATE public.whatsapp_queue
-- SET status = 'needs_review',
--     error_message = 'phone_needs_review:unfixable_by_the_rule',
--     updated_at = NOW()
-- WHERE status IN ('pending', 'queued')
--   AND regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g')
--       !~ '^201[0125][0-9]{8}$';
--
-- 3c. Validating the constraint is a schema change, so it does not live here:
-- it belongs to a migration. The constraint is
-- public.whatsapp_queue.whatsapp_queue_sendable_is_egyptian_mobile (migration
-- 20261230_161). Run the validation as the last step, after 3a and 3b, from the
-- SQL editor, as a statement of its own.
