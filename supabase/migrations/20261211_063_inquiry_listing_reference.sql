-- 20261211_063 · inquiries.listing_id — the unit an inquiry is about
--
-- Why: public.inquiries records zone / property_type / budget / mode, but it
-- has no reference to the unit the visitor was looking at, so "which units are
-- most requested" cannot be answered from this table at all. The demand that
-- does exist today is viewings.unit_id (booked viewings) and
-- client_matches.listing_id (matches sent). This column closes that gap at the
-- source, one nullable reference per inquiry.
--
-- Nullable and unbackfilled on purpose: every historical row stays valid, and
-- the ingest keeps working unchanged until the public form starts sending the
-- reference.
--
-- No foreign key, following the precedent documented on viewings.unit_id
-- (schema.sql): listing ids in intake payloads are not guaranteed to be rows in
-- public.listings (seed and sheet-sourced codes exist), so an FK would reject
-- legitimate submissions. The column stores whatever the client page sends.
--
-- Ordering note for deploy: the API writes listing_id only when the request
-- carries one, and retries without it if PostgREST rejects the column, so this
-- migration can be applied before or after the app deploy.

ALTER TABLE public.inquiries
  ADD COLUMN IF NOT EXISTS listing_id TEXT;

COMMENT ON COLUMN public.inquiries.listing_id IS
  'Listing (unit) the inquiry was submitted from; NULL for general inquiries and all historical rows.';

CREATE INDEX IF NOT EXISTS idx_inquiries_listing_id
  ON public.inquiries (listing_id, created_at DESC)
  WHERE listing_id IS NOT NULL;
