-- 20261227_156_postgres_query_and_index_optimizations.sql
-- Supabase Postgres best-practices pass (idempotent, transaction-safe):
--   1. Partial index matching PUBLIC_SURFACE_STATUSES ('active', 'available')
--      so /api/inventory/v2 and /api/listings/count can use keyset index scans
--      (migration 134 only predicated status = 'active').
--   2. Partial composite indexes for /api/inventory and /api/feeds/property-finder
--      ordering on (updated_at DESC, id DESC).
--   3. Partial composite index for whatsapp_queue active backlog & SLA checks.
--   4. Partial indexes on unindexed foreign key columns to avoid seq scans on
--      JOINs and ON DELETE SET NULL cascades.
--   5. Wrap bare auth.uid() in (SELECT auth.uid()) inside the four remaining
--      staff-read RLS policies so Postgres evaluates auth.uid() once per query
--      (InitPlan) instead of once per scanned row.

-- 1. Public surface keyset cursor index matching PUBLIC_SURFACE_STATUSES
CREATE INDEX IF NOT EXISTS idx_listings_public_surface_cursor
  ON public.listings (id)
  WHERE status IN ('active', 'available')
    AND publish_status = 'PUBLISHABLE';

-- 2. Partial composite indexes for public feed ordering (updated_at DESC, id DESC)
CREATE INDEX IF NOT EXISTS idx_listings_public_updated_id
  ON public.listings (updated_at DESC, id DESC)
  WHERE status = 'active'
    AND publish_status = 'PUBLISHABLE';

CREATE INDEX IF NOT EXISTS idx_listings_pf_sale_updated_id
  ON public.listings (updated_at DESC, id DESC, price)
  WHERE status = 'active'
    AND publish_status = 'PUBLISHABLE'
    AND deal_type IN ('sale', 'resale');

-- 3. Active WhatsApp queue backlog & scheduler index
CREATE INDEX IF NOT EXISTS idx_whatsapp_queue_active_scheduled
  ON public.whatsapp_queue (status, scheduled_for)
  WHERE status IN ('queued', 'pending');

-- 4. Foreign-key indexes on nullable FK columns (partial: non-null rows only)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'whatsapp_queue'
      AND column_name = 'approval_audit_id'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_whatsapp_queue_approval_audit_id
      ON public.whatsapp_queue (approval_audit_id)
      WHERE approval_audit_id IS NOT NULL;
  END IF;

  IF to_regclass('public.owner_listing_intakes') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_owner_listing_intakes_duplicate_of
      ON public.owner_listing_intakes (duplicate_of)
      WHERE duplicate_of IS NOT NULL;
  END IF;

  IF to_regclass('public.owner_inbound_events') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_owner_inbound_events_intake_id
      ON public.owner_inbound_events (intake_id)
      WHERE intake_id IS NOT NULL;
  END IF;

  IF to_regclass('public.listing_waiting_list') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_listing_waiting_list_listing_id
      ON public.listing_waiting_list (listing_id)
      WHERE listing_id IS NOT NULL;
  END IF;
END $$;

-- 5. Cache auth.uid() via (SELECT auth.uid()) in the remaining four RLS policies
DO $$
BEGIN
  IF to_regclass('public.owner_inbound_events') IS NOT NULL THEN
    DROP POLICY IF EXISTS staff_read_owner_inbound_events ON public.owner_inbound_events;
    CREATE POLICY staff_read_owner_inbound_events
      ON public.owner_inbound_events
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = (SELECT auth.uid())
            AND p.role IN ('superadmin', 'admin', 'manager', 'auditor')
        )
      );
  END IF;

  IF to_regclass('public.owner_listing_intakes') IS NOT NULL THEN
    DROP POLICY IF EXISTS staff_read_owner_listing_intakes ON public.owner_listing_intakes;
    CREATE POLICY staff_read_owner_listing_intakes
      ON public.owner_listing_intakes
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = (SELECT auth.uid())
            AND p.role IN ('superadmin', 'admin', 'manager', 'auditor')
        )
      );
  END IF;

  IF to_regclass('public.access_requests') IS NOT NULL THEN
    DROP POLICY IF EXISTS staff_read_access_requests ON public.access_requests;
    CREATE POLICY staff_read_access_requests
      ON public.access_requests
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = (SELECT auth.uid())
            AND p.role IN ('superadmin', 'admin', 'auditor')
        )
      );
  END IF;

  IF to_regclass('public.hermes_client_reply_queue') IS NOT NULL THEN
    DROP POLICY IF EXISTS hermes_client_reply_staff_read ON public.hermes_client_reply_queue;
    CREATE POLICY hermes_client_reply_staff_read
      ON public.hermes_client_reply_queue
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = (SELECT auth.uid())
            AND p.role IN ('superadmin', 'admin', 'manager', 'auditor')
        )
      );
  END IF;
END $$;
