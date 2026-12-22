-- 20261220_082_lead_listing_link.sql
-- The link between a lead and the units that fit it, and the reverse.
-- Both are SECURITY INVOKER: the caller's RLS applies, so a staff member only
-- ever sees matches inside their own rows and a partner only inside its scope.

BEGIN;

CREATE OR REPLACE FUNCTION public.matching_listings(p_lead_id text, p_limit integer DEFAULT 20)
RETURNS TABLE (
  listing_id text, code text, title text, compound text, property_type text,
  deal_type text, price numeric, area_sqm numeric, bedrooms integer, status text,
  match_reason text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH l AS (
    SELECT id,
           target_compound,
           nullif(btrim(coalesce(preferred_property_type, target_property_type, '')), '') AS ptype,
           budget_min,
           budget_max
      FROM public.leads
     WHERE id = p_lead_id
  )
  SELECT li.id, li.code, li.title, li.compound, li.property_type,
         li.deal_type, li.price, li.area_sqm, li.bedrooms, li.status,
         concat_ws(' · ',
           CASE WHEN lower(btrim(li.compound)) = lower(btrim(l.target_compound)) THEN 'same compound' END,
           CASE WHEN l.ptype IS NOT NULL AND lower(btrim(li.property_type)) = lower(btrim(l.ptype)) THEN 'same type' END,
           CASE WHEN l.budget_max IS NOT NULL AND li.price <= l.budget_max THEN 'within budget' END
         )
    FROM l
    JOIN public.listings li
      ON lower(btrim(li.compound)) = lower(btrim(l.target_compound))
   WHERE li.status = 'active'
     AND (l.ptype IS NULL OR lower(btrim(li.property_type)) = lower(btrim(l.ptype)))
     AND (l.budget_max IS NULL OR li.price <= l.budget_max * 1.15)
     AND (l.budget_min IS NULL OR li.price >= l.budget_min * 0.85)
   ORDER BY (CASE WHEN l.budget_max IS NOT NULL AND li.price <= l.budget_max THEN 0 ELSE 1 END),
            li.price ASC NULLS LAST
   LIMIT greatest(1, least(coalesce(p_limit, 20), 100))
$$;

CREATE OR REPLACE FUNCTION public.matching_leads(p_listing_id text, p_limit integer DEFAULT 20)
RETURNS TABLE (
  lead_id text, full_name text, phone text, status text, pipeline_stage text,
  budget_min numeric, budget_max numeric, assigned_agent_id uuid, match_reason text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH li AS (
    SELECT id, compound, nullif(btrim(coalesce(property_type, '')), '') AS ptype, price
      FROM public.listings
     WHERE id = p_listing_id
  )
  SELECT l.id, l.full_name, l.phone, l.status, l.pipeline_stage,
         l.budget_min, l.budget_max, l.assigned_agent_id,
         concat_ws(' · ',
           CASE WHEN lower(btrim(li.compound)) = lower(btrim(l.target_compound)) THEN 'same compound' END,
           CASE WHEN li.ptype IS NOT NULL AND lower(btrim(li.ptype)) = lower(btrim(coalesce(l.preferred_property_type, l.target_property_type))) THEN 'same type' END,
           CASE WHEN l.budget_max IS NOT NULL AND li.price <= l.budget_max THEN 'within budget' END
         )
    FROM li
    JOIN public.leads l
      ON lower(btrim(l.target_compound)) = lower(btrim(li.compound))
   WHERE coalesce(l.archived, false) = false
     AND (li.ptype IS NULL OR nullif(btrim(coalesce(l.preferred_property_type, l.target_property_type, '')), '') IS NULL
          OR lower(btrim(coalesce(l.preferred_property_type, l.target_property_type))) = lower(btrim(li.ptype)))
     AND (l.budget_max IS NULL OR li.price <= l.budget_max * 1.15)
   ORDER BY (CASE WHEN l.budget_max IS NOT NULL AND li.price <= l.budget_max THEN 0 ELSE 1 END),
            l.created_at DESC
   LIMIT greatest(1, least(coalesce(p_limit, 20), 100))
$$;

REVOKE ALL ON FUNCTION public.matching_listings(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.matching_leads(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.matching_listings(text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.matching_leads(text, integer) TO authenticated, service_role;

COMMIT;
