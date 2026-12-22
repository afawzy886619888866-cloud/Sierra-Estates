-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_079_drop_setup_bundle_tokens.sql — remove the one-time setup route's table
--
-- Owner order 2026-12-21 (02:01 EET, relayed by main): the temporary route
-- /api/setup/env-bundle exists only long enough to hand one machine its env
-- files. A second PR removes the route, and this migration removes the table
-- it read from, so nothing is left that could serve a bundle again.
--
-- The route is deleted in the same change. After this migration the only
-- remaining trace of a served bundle is in the Worker's own request logs.
-- ═══════════════════════════════════════════════════════════════════════════

DROP TABLE IF EXISTS public.setup_bundle_tokens;
