-- 20261220_081_admin_query_indexes.sql
-- Query paths behind the admin grids: 31,187 listings and 1,052 leads.
-- Every index below is named after the filter/sort it serves. Idempotent.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Listings: the grid's default sort and its filters
CREATE INDEX IF NOT EXISTS idx_listings_created_at_desc   ON public.listings (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_listings_updated_at_desc   ON public.listings (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_listings_managed_by        ON public.listings (managed_by) WHERE managed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_listings_status_created    ON public.listings (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_listings_publish_created   ON public.listings (publish_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_listings_dealtype_price    ON public.listings (deal_type, price);
CREATE INDEX IF NOT EXISTS idx_listings_beds_area         ON public.listings (bedrooms, area_sqm);
CREATE INDEX IF NOT EXISTS idx_listings_compound_lower    ON public.listings (lower(btrim(compound)));
CREATE INDEX IF NOT EXISTS idx_listings_compound_type     ON public.listings (lower(btrim(compound)), lower(btrim(property_type)));
CREATE INDEX IF NOT EXISTS idx_listings_title_trgm        ON public.listings USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_listings_compound_trgm     ON public.listings USING gin (compound gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_listings_code_trgm         ON public.listings USING gin (code gin_trgm_ops);

-- Leads: own-rows filter, status chips, compound match, search
CREATE INDEX IF NOT EXISTS idx_leads_assigned_created     ON public.leads (assigned_agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_assigned_status      ON public.leads (assigned_agent_id, status);
CREATE INDEX IF NOT EXISTS idx_leads_target_compound_lower ON public.leads (lower(btrim(target_compound)));
CREATE INDEX IF NOT EXISTS idx_leads_name_trgm            ON public.leads USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_phone_trgm           ON public.leads USING gin (phone gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_profiles_role_lower        ON public.profiles (lower(role));

COMMIT;
