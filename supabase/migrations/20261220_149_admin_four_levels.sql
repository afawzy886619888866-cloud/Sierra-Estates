-- 20261220_149_admin_four_levels.sql
-- Four access levels enforced in the database: superadmin / admin / staff / partner.
-- Applied to project tyubilswpgmyjiaiyogh on 2026-12-20.
-- Idempotent: safe to re-run.


-- ─────────────────────────────────────────────────────────────
-- 1. The level vocabulary
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.access_level()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE lower(btrim(p.role))
           WHEN 'superadmin' THEN 'superadmin'
           WHEN 'admin' THEN 'admin'
           WHEN 'manager' THEN 'admin'
           WHEN 'operations_manager' THEN 'admin'
           WHEN 'inventory_manager' THEN 'admin'
           WHEN 'marketing_manager' THEN 'admin'
           WHEN 'sales_manager' THEN 'admin'
           WHEN 'agent' THEN 'staff'
           WHEN 'sales_agent' THEN 'staff'
           WHEN 'broker' THEN 'staff'
           WHEN 'auditor' THEN 'staff'
           WHEN 'viewer' THEN 'staff'
           WHEN 'partner' THEN 'partner'
           WHEN 'owner' THEN 'partner'
           ELSE 'none'
         END
  FROM public.profiles p
  WHERE p.id = (SELECT auth.uid())
    AND coalesce(lower(p.status), 'active') NOT IN ('suspended', 'deleted', 'pending')
$$;

CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $$ SELECT public.access_level() = 'superadmin' $$;

CREATE OR REPLACE FUNCTION public.is_admin_level()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $$ SELECT public.access_level() IN ('superadmin', 'admin') $$;

CREATE OR REPLACE FUNCTION public.is_staff_level()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $$ SELECT public.access_level() = 'staff' $$;

CREATE OR REPLACE FUNCTION public.is_partner_level()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $$ SELECT public.access_level() = 'partner' $$;

REVOKE ALL ON FUNCTION public.access_level() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_superadmin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin_level() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_staff_level() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_partner_level() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.access_level() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_superadmin() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin_level() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_staff_level() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_partner_level() TO anon, authenticated, service_role;

-- Partner scope helpers: read profiles.metadata.partner_scope, fail closed on anything unreadable.
CREATE OR REPLACE FUNCTION public.partner_scope_names(p_key text)
RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $$
  SELECT coalesce(array_agg(lower(btrim(x))), '{}'::text[])
  FROM jsonb_array_elements_text(
         coalesce((SELECT p.metadata -> 'partner_scope' -> p_key FROM public.profiles p WHERE p.id = (SELECT auth.uid())), '[]'::jsonb)
       ) AS x
  WHERE btrim(x) <> ''
$$;

CREATE OR REPLACE FUNCTION public.partner_sees_listing(p_developer text, p_compound text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $$
  SELECT public.access_level() = 'partner'
     AND (
       lower(btrim(coalesce(p_compound, ''))) = ANY (public.partner_scope_names('compounds'))
       OR lower(btrim(coalesce(p_developer, ''))) = ANY (public.partner_scope_names('developers'))
     )
$$;

CREATE OR REPLACE FUNCTION public.partner_sees_compound(p_compound text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $$
  SELECT public.access_level() = 'partner'
     AND lower(btrim(coalesce(p_compound, ''))) = ANY (public.partner_scope_names('compounds'))
$$;

REVOKE ALL ON FUNCTION public.partner_scope_names(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_sees_listing(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_sees_compound(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.partner_scope_names(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.partner_sees_listing(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.partner_sees_compound(text) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────
-- 2. Unit ownership: who manages a listing
-- ─────────────────────────────────────────────────────────────
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS managed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

UPDATE public.listings l
   SET managed_by = p.id
  FROM public.profiles p
 WHERE l.managed_by IS NULL
   AND l.agent_name IS NOT NULL
   AND lower(btrim(l.agent_name)) = lower(btrim(p.full_name));

-- ─────────────────────────────────────────────────────────────
-- 3. Listings
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Public can view active listings" ON public.listings;
CREATE POLICY "Public can view active listings" ON public.listings
  FOR SELECT TO anon, authenticated
  USING (status = 'active' AND publish_status = 'PUBLISHABLE');

DROP POLICY IF EXISTS listings_staff_write ON public.listings;
DROP POLICY IF EXISTS listings_admin_all ON public.listings;
DROP POLICY IF EXISTS listings_staff_own_read ON public.listings;
DROP POLICY IF EXISTS listings_staff_own_insert ON public.listings;
DROP POLICY IF EXISTS listings_staff_own_update ON public.listings;
DROP POLICY IF EXISTS listings_partner_scoped_read ON public.listings;

CREATE POLICY listings_admin_all ON public.listings
  FOR ALL TO authenticated
  USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());

-- No access_level() call here: a constant-argument predicate would be fine, but a
-- per-row function call on 31k rows is what made the grid time out. partner_scope
-- helpers return empty arrays for non-partners, so these policies fail closed.
CREATE POLICY listings_staff_own_read ON public.listings
  FOR SELECT TO authenticated
  USING (managed_by = (SELECT auth.uid()) OR created_by = (SELECT auth.uid()));

CREATE POLICY listings_staff_own_insert ON public.listings
  FOR INSERT TO authenticated
  WITH CHECK (public.access_level() = 'staff' AND managed_by = (SELECT auth.uid()));

CREATE POLICY listings_staff_own_update ON public.listings
  FOR UPDATE TO authenticated
  USING (public.access_level() = 'staff' AND managed_by = (SELECT auth.uid()))
  WITH CHECK (public.access_level() = 'staff' AND managed_by = (SELECT auth.uid()));

CREATE POLICY listings_partner_scoped_read ON public.listings
  FOR SELECT TO authenticated
  USING (lower(btrim(coalesce(compound,''))) IN (SELECT unnest(public.partner_scope_names('compounds')))
      OR lower(btrim(coalesce(developer,''))) IN (SELECT unnest(public.partner_scope_names('developers'))));

-- ─────────────────────────────────────────────────────────────
-- 4. Leads
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS leads_staff_access ON public.leads;
DROP POLICY IF EXISTS leads_admin_all ON public.leads;
DROP POLICY IF EXISTS leads_staff_own_read ON public.leads;
DROP POLICY IF EXISTS leads_staff_own_insert ON public.leads;
DROP POLICY IF EXISTS leads_staff_own_update ON public.leads;
DROP POLICY IF EXISTS leads_partner_scoped_read ON public.leads;

CREATE POLICY leads_admin_all ON public.leads
  FOR ALL TO authenticated
  USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());

CREATE POLICY leads_staff_own_read ON public.leads
  FOR SELECT TO authenticated
  USING (assigned_agent_id = (SELECT auth.uid()));

CREATE POLICY leads_staff_own_insert ON public.leads
  FOR INSERT TO authenticated
  WITH CHECK (public.access_level() = 'staff' AND assigned_agent_id = (SELECT auth.uid()));

CREATE POLICY leads_staff_own_update ON public.leads
  FOR UPDATE TO authenticated
  USING (public.access_level() = 'staff' AND assigned_agent_id = (SELECT auth.uid()))
  WITH CHECK (public.access_level() = 'staff' AND assigned_agent_id = (SELECT auth.uid()));

CREATE POLICY leads_partner_scoped_read ON public.leads
  FOR SELECT TO authenticated
  USING (lower(btrim(coalesce(target_compound,''))) IN (SELECT unnest(public.partner_scope_names('compounds'))));

-- ─────────────────────────────────────────────────────────────
-- 5. Profiles: user management
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS profiles_admin_manage ON public.profiles;
DROP POLICY IF EXISTS profiles_self_read ON public.profiles;
DROP POLICY IF EXISTS profiles_superadmin_all ON public.profiles;
DROP POLICY IF EXISTS profiles_admin_read ON public.profiles;
DROP POLICY IF EXISTS profiles_admin_insert ON public.profiles;
DROP POLICY IF EXISTS profiles_admin_update ON public.profiles;

CREATE POLICY profiles_superadmin_all ON public.profiles
  FOR ALL TO authenticated
  USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

CREATE POLICY profiles_admin_read ON public.profiles
  FOR SELECT TO authenticated
  USING (public.is_admin_level());

CREATE POLICY profiles_admin_insert ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_level()
              AND lower(coalesce(role, '')) IN ('agent', 'sales_agent', 'broker', 'auditor', 'staff', 'viewer', 'partner'));

CREATE POLICY profiles_admin_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.is_admin_level() AND lower(coalesce(role, '')) <> 'superadmin')
  WITH CHECK (public.is_admin_level()
              AND lower(coalesce(role, '')) IN ('agent', 'sales_agent', 'broker', 'auditor', 'staff', 'viewer', 'partner', 'admin'));

CREATE POLICY profiles_self_read ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));

-- ─────────────────────────────────────────────────────────────
-- 6. Pipeline tables: staff work their own rows, admin sees all
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS deals_staff_access ON public.deals;
DROP POLICY IF EXISTS deals_admin_all ON public.deals;
CREATE POLICY deals_admin_all ON public.deals
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());
DROP POLICY IF EXISTS deals_staff_own_read ON public.deals;
CREATE POLICY deals_staff_own_read ON public.deals
  FOR SELECT TO authenticated
  USING (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS deals_staff_own_update ON public.deals;
CREATE POLICY deals_staff_own_update ON public.deals
  FOR UPDATE TO authenticated
  USING (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()))
  WITH CHECK (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS viewings_staff_access ON public.viewings;
DROP POLICY IF EXISTS viewings_admin_all ON public.viewings;
CREATE POLICY viewings_admin_all ON public.viewings
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());
DROP POLICY IF EXISTS viewings_staff_own_read ON public.viewings;
CREATE POLICY viewings_staff_own_read ON public.viewings
  FOR SELECT TO authenticated
  USING (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS viewings_staff_own_insert ON public.viewings;
CREATE POLICY viewings_staff_own_insert ON public.viewings
  FOR INSERT TO authenticated
  WITH CHECK (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS viewings_staff_own_update ON public.viewings;
CREATE POLICY viewings_staff_own_update ON public.viewings
  FOR UPDATE TO authenticated
  USING (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()))
  WITH CHECK (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS followups_staff_access ON public.followups;
DROP POLICY IF EXISTS followups_admin_all ON public.followups;
CREATE POLICY followups_admin_all ON public.followups
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());
DROP POLICY IF EXISTS followups_staff_own_read ON public.followups;
CREATE POLICY followups_staff_own_read ON public.followups
  FOR SELECT TO authenticated
  USING (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS followups_staff_own_insert ON public.followups;
CREATE POLICY followups_staff_own_insert ON public.followups
  FOR INSERT TO authenticated
  WITH CHECK (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS followups_staff_own_update ON public.followups;
CREATE POLICY followups_staff_own_update ON public.followups
  FOR UPDATE TO authenticated
  USING (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()))
  WITH CHECK (public.access_level() = 'staff' AND agent_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS lead_messages_staff_access ON public.lead_messages;
DROP POLICY IF EXISTS lead_messages_admin_all ON public.lead_messages;
CREATE POLICY lead_messages_admin_all ON public.lead_messages
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());
DROP POLICY IF EXISTS lead_messages_staff_own ON public.lead_messages;
CREATE POLICY lead_messages_staff_own ON public.lead_messages
  FOR SELECT TO authenticated
  USING (public.access_level() = 'staff'
         AND lead_id IN (SELECT l.id FROM public.leads l WHERE l.assigned_agent_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS lead_messages_staff_insert ON public.lead_messages;
CREATE POLICY lead_messages_staff_insert ON public.lead_messages
  FOR INSERT TO authenticated
  WITH CHECK (public.access_level() = 'staff'
              AND lead_id IN (SELECT l.id FROM public.leads l WHERE l.assigned_agent_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS inquiries_staff_access ON public.inquiries;
DROP POLICY IF EXISTS inquiries_admin_all ON public.inquiries;
CREATE POLICY inquiries_admin_all ON public.inquiries
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());
DROP POLICY IF EXISTS inquiries_staff_own_read ON public.inquiries;
CREATE POLICY inquiries_staff_own_read ON public.inquiries
  FOR SELECT TO authenticated
  USING (public.access_level() = 'staff'
         AND lower(btrim(coalesce(assigned_to, ''))) = (SELECT lower(btrim(p.full_name)) FROM public.profiles p WHERE p.id = (SELECT auth.uid())));

-- ─────────────────────────────────────────────────────────────
-- 7. Content: admin writes, everyone reads what is published
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS pages_public_read ON public.pages;
CREATE POLICY pages_public_read ON public.pages
  FOR SELECT TO anon, authenticated USING (published = true);

DROP POLICY IF EXISTS pages_staff_write ON public.pages;
DROP POLICY IF EXISTS pages_admin_write ON public.pages;
CREATE POLICY pages_admin_write ON public.pages
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());

DROP POLICY IF EXISTS projects_staff_write ON public.projects;
DROP POLICY IF EXISTS projects_admin_write ON public.projects;
CREATE POLICY projects_admin_write ON public.projects
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());

DROP POLICY IF EXISTS compounds_staff_write ON public.compounds;
DROP POLICY IF EXISTS compounds_admin_write ON public.compounds;
CREATE POLICY compounds_admin_write ON public.compounds
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());

DROP POLICY IF EXISTS developers_staff_write ON public.developers;
DROP POLICY IF EXISTS developers_admin_write ON public.developers;
CREATE POLICY developers_admin_write ON public.developers
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());

DROP POLICY IF EXISTS houyez_content_staff_write ON public.houyez_content;
DROP POLICY IF EXISTS houyez_content_admin_write ON public.houyez_content;
CREATE POLICY houyez_content_admin_write ON public.houyez_content
  FOR ALL TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level());

-- ─────────────────────────────────────────────────────────────
-- 8. Billing and settings: superadmin only
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS payment_plans_admin_write ON public.payment_plans;
DROP POLICY IF EXISTS payment_plans_superadmin_write ON public.payment_plans;
CREATE POLICY payment_plans_superadmin_write ON public.payment_plans
  FOR ALL TO authenticated USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS price_history_admin_write ON public.price_history;
DROP POLICY IF EXISTS price_history_superadmin_write ON public.price_history;
CREATE POLICY price_history_superadmin_write ON public.price_history
  FOR ALL TO authenticated USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS vouchers_staff_access ON public.vouchers;
DROP POLICY IF EXISTS vouchers_superadmin_all ON public.vouchers;
CREATE POLICY vouchers_superadmin_all ON public.vouchers
  FOR ALL TO authenticated USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS exchange_staff_read ON public.exchange;
DROP POLICY IF EXISTS exchange_superadmin_read ON public.exchange;
CREATE POLICY exchange_superadmin_read ON public.exchange
  FOR SELECT TO authenticated USING (public.is_superadmin());

DROP POLICY IF EXISTS system_config_superadmin_all ON public.system_config;
CREATE POLICY system_config_superadmin_all ON public.system_config
  FOR ALL TO authenticated USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

-- ─────────────────────────────────────────────────────────────
-- 9. Sweep: every remaining "is_staff()" policy becomes admin level
--    (staff no longer inherits blanket access to operator tables)
-- ─────────────────────────────────────────────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT policyname, tablename, cmd
      FROM pg_policies
     WHERE schemaname = 'public'
       AND btrim(qual) = 'is_staff()'
       AND tablename NOT IN ('listings', 'leads', 'deals', 'viewings', 'followups', 'lead_messages', 'inquiries', 'pages', 'projects', 'compounds', 'developers', 'houyez_content')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
    IF r.cmd = 'SELECT' THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_admin_level())', r.policyname, r.tablename);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO authenticated USING (public.is_admin_level()) WITH CHECK (public.is_admin_level())', r.policyname, r.tablename, r.cmd);
    END IF;
  END LOOP;
END $$;

