-- 153 — the public read needs the new column GRANTED, or every listing 503s.
--
-- WHAT HAPPENED (2026-12-26). Migration 147 added public.listings.reconfirmed_at
-- and the public reads started selecting it. Migration 041 had replaced the
-- table-level SELECT on public.listings with a COLUMN-BY-COLUMN grant to anon
-- and authenticated — a deliberate PII hardening, and the reason a new column
-- is not readable by default. So the anon role had no privilege on the new
-- column, PostgREST answered "permission denied", and every public listing read
-- that names it errored:
--
--   GET /api/listings            -> 503 listings_read_failed
--   GET /api/listings/<id>       -> 503 "Listing lookup unavailable"
--   /properties                  -> 200 with no units (a read failure rendered
--                                   as an empty catalogue)
--   GET /api/listings?limit=5    -> still worked: that path reads through the
--                                   service role, which is not subject to grants
--
-- The site was in that state from the #1288 deploy until this migration. The
-- lesson is in the list above: a read failure that renders as "no units" is
-- indistinguishable from an empty catalogue, and only the paths that read as
-- anon showed it.
--
-- THE FIX is the grant the column should have shipped with. reconfirm_note is
-- deliberately NOT granted: it is staff text about a unit, not public data, and
-- the public reads never select it.
--
-- notify pgrst is included because PostgREST caches the schema and the
-- privileges it can see; a grant without a reload leaves the API answering from
-- the old picture.

GRANT SELECT (reconfirmed_at) ON public.listings TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
