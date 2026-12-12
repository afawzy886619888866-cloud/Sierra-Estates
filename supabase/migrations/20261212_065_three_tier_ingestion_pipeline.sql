-- ═══════════════════════════════════════════════════════════════════════════
-- 20261212_065 — THREE-TIER UNIT INGESTION PIPELINE
--
-- Owner directive 2026-12-12: every unit entering the master inventory must
-- carry the tier it arrived through, and a lower tier may never outrank a
-- higher one:
--
--   tier 1  source_tier = 'owner'            — direct-owner workflow
--   tier 2  source_tier = 'property_finder'  — newest Property Finder ads
--   tier 3  source_tier = 'broker_top_50'    — best 50 broker units per run
--   (legacy = pre-existing rows that predate the tier model; ranked last)
--
-- Deduplication is COMPOSITE and enforced in the database, not only in code:
--   compound + unit type + area (±3 %) + bedrooms + price (±5 %)
--   + normalized phone.
-- A BEFORE INSERT trigger rejects any row that already has a within-tolerance
-- sibling, so a duplicate cannot enter the master inventory even if a future
-- workflow forgets to call the dedupe probe. `dedupe_exempt` is the documented
-- human escape hatch for genuinely distinct identical units (same owner, same
-- compound, same spec, same price) — it is never set by automation.
--
-- 100 % ADDITIVE & IDEMPOTENT. Depends on 064 (listing_source_tier).
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. Tier columns ────────────────────────────────────────────────────────

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS source_tier          TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS source_tier_rank     SMALLINT NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS tier_ingest_run_id   UUID,
  ADD COLUMN IF NOT EXISTS tier_overridden_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tier_overridden_from TEXT,
  ADD COLUMN IF NOT EXISTS dedupe_bucket        TEXT,
  ADD COLUMN IF NOT EXISTS dedupe_exempt        BOOLEAN NOT NULL DEFAULT FALSE;

-- Closed vocabulary. A typo'd tier must fail loudly, not rank silently.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_listings_source_tier'
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT ck_listings_source_tier
      CHECK (source_tier IN ('owner', 'property_finder', 'broker_top_50', 'legacy'));
  END IF;
END $$;

-- Rank is derived, never hand-written: it stays correct even when a row is
-- updated by a path that predates this migration.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_listings_source_tier_rank'
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT ck_listings_source_tier_rank
      CHECK (
        (source_tier = 'owner'           AND source_tier_rank = 1) OR
        (source_tier = 'property_finder' AND source_tier_rank = 2) OR
        (source_tier = 'broker_top_50'   AND source_tier_rank = 3) OR
        (source_tier = 'legacy'          AND source_tier_rank = 4)
      );
  END IF;
END $$;

DROP TRIGGER IF EXISTS listings_source_tier_rank_sync ON public.listings;
CREATE OR REPLACE FUNCTION public.sync_listings_source_tier_rank()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.source_tier_rank := CASE NEW.source_tier
    WHEN 'owner'           THEN 1
    WHEN 'property_finder' THEN 2
    WHEN 'broker_top_50'   THEN 3
    ELSE 4
  END;
  RETURN NEW;
END;
$$;

CREATE TRIGGER listings_source_tier_rank_sync
  BEFORE INSERT OR UPDATE OF source_tier ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.sync_listings_source_tier_rank();

-- ─── 2. Normalization helpers (shared by the bucket, the trigger and callers) ─

-- Compound / unit-type normalization: the same compound is written many ways
-- ("Mountain View", "mountain view", "Moutain View", "MV"). ASCII fold, strip
-- diacritics, collapse separators, drop common noise words.
CREATE OR REPLACE FUNCTION public.norm_inventory_text(p TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT btrim(COALESCE(
    NULLIF(
      regexp_replace(
        regexp_replace(
          lower(
            translate(
              -- Arabic compound names are not transliterated here; the Arabic
              -- aliases are handled by the caller's canonical compound map.
              COALESCE(p, ''),
              'áàâäãåéèêëíìîïóòôöõúùûüçñÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑ',
              'aaaaaaeeeeiiiiooooouuuucnaaaaaaeeeeiiiiooooouuuucn'
            )
          ),
          '[^a-z0-9]+', ' ', 'g'
        ),
        '\s+', ' ', 'g'
      ),
      ''
    ),
    ''
  ));
$$;

-- Egyptian phone normalization: 2010XXXXXXXX / +20 10XXXXXXXX / 010XXXXXXXX
-- all land on the same 11-digit national form. Non-Egyptian numbers are
-- reduced to their bare digits so two spellings still match.
CREATE OR REPLACE FUNCTION public.norm_inventory_phone(p TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  WITH d AS (
    SELECT regexp_replace(COALESCE(p, ''), '[^0-9]', '', 'g') AS digits
  ),
  stripped AS (
    SELECT CASE
      WHEN length(digits) = 13 AND digits LIKE '20%' THEN substr(digits, 3)
      WHEN length(digits) = 12 AND digits LIKE '20%' THEN substr(digits, 3)
      ELSE digits
    END AS n
    FROM d
  )
  SELECT CASE
    WHEN length(n) = 11 AND n LIKE '01%' THEN n
    WHEN length(n) = 10 AND n LIKE '1%'  THEN '0' || n
    ELSE n
  END
  FROM stripped;
$$;

-- Coarse bucket: everything EXCEPT the tolerant numerics. Indexing this makes
-- the duplicate probe an index range scan instead of a table scan.
CREATE OR REPLACE FUNCTION public.listing_dedupe_bucket(
  p_compound  TEXT,
  p_type      TEXT,
  p_bedrooms  INT,
  p_phone     TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT md5(
    COALESCE(public.norm_inventory_text(p_compound), '') || '|' ||
    COALESCE(public.norm_inventory_text(p_type), '')     || '|' ||
    COALESCE(COALESCE(p_bedrooms, 0)::TEXT, '')           || '|' ||
    COALESCE(public.norm_inventory_phone(p_phone), '')
  );
$$;

-- Deterministic band key used for the exact-duplicate unique index. Area is
-- banded at 3 % and price at 5 %, which is what makes a re-post of the same
-- unit collide while a genuinely different unit does not.
CREATE OR REPLACE FUNCTION public.listing_dedupe_band(
  p_compound  TEXT,
  p_type      TEXT,
  p_bedrooms  INT,
  p_area      NUMERIC,
  p_price     NUMERIC,
  p_phone     TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT md5(
    public.listing_dedupe_bucket(p_compound, p_type, p_bedrooms, p_phone) || '|' ||
    -- 3 % geometric bands: floor(ln(area)/ln(1.03)) is stable for area > 0.
    COALESCE(floor(ln(GREATEST(COALESCE(p_area, 0), 1)) / ln(1.03))::TEXT, '') || '|' ||
    COALESCE(floor(ln(GREATEST(COALESCE(p_price, 0), 1)) / ln(1.05))::TEXT, '')
  );
$$;

COMMENT ON FUNCTION public.listing_dedupe_band(TEXT, TEXT, INT, NUMERIC, NUMERIC, TEXT) IS
  'Exact-duplicate band (migration 065): compound + unit type + bedrooms + normalized phone, plus area banded at 3% and price at 5%. Two listings with the same band are the same unit.';

GRANT EXECUTE ON FUNCTION public.norm_inventory_text(TEXT)      TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.norm_inventory_phone(TEXT)     TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listing_dedupe_bucket(TEXT, TEXT, INT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listing_dedupe_band(TEXT, TEXT, INT, NUMERIC, NUMERIC, TEXT) TO anon, authenticated, service_role;

-- ─── 3. Tolerant duplicate probe ────────────────────────────────────────────
-- Returns every existing row that is a duplicate of the candidate, using the
-- exact ±3 % area / ±5 % price windows (NOT the bands — bands can straddle a
-- boundary, this probe cannot). Used by the ingestion pipeline BEFORE insert
-- so it can merge/enrich instead of failing on the trigger.

CREATE OR REPLACE FUNCTION public.rpc_listing_duplicate_probe(
  p_compound TEXT,
  p_type     TEXT,
  p_bedrooms INT,
  p_area     NUMERIC,
  p_price    NUMERIC,
  p_phone    TEXT,
  p_exclude_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  id TEXT,
  code TEXT,
  source_tier TEXT,
  source_tier_rank SMALLINT,
  compound TEXT,
  property_type TEXT,
  bedrooms INT,
  area_sqm NUMERIC,
  price NUMERIC,
  owner_phone TEXT,
  status TEXT,
  publish_status TEXT,
  area_delta_pct NUMERIC,
  price_delta_pct NUMERIC
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    l.id,
    l.code,
    l.source_tier,
    l.source_tier_rank,
    l.compound,
    l.property_type,
    l.bedrooms,
    l.area_sqm,
    l.price,
    l.owner_phone,
    l.status,
    l.publish_status,
    CASE WHEN COALESCE(p_area, 0) > 0
         THEN round(ABS(COALESCE(l.area_sqm, 0) - p_area) / p_area * 100, 2)
         ELSE NULL END,
    CASE WHEN COALESCE(p_price, 0) > 0
         THEN round(ABS(COALESCE(l.price, 0) - p_price) / p_price * 100, 2)
         ELSE NULL END
  FROM public.listings l
  WHERE (p_exclude_id IS NULL OR l.id <> p_exclude_id)
    AND l.dedupe_exempt = FALSE
    AND (
      -- exact phone bucket
      l.dedupe_bucket = public.listing_dedupe_bucket(p_compound, p_type, p_bedrooms, p_phone)
      -- OR adopt an unowned row: a Property Finder ad that carries no phone is
      -- a weaker claim on the unit than a direct owner, so an owner submission
      -- must be able to find and enrich it.
      OR (
        public.norm_inventory_phone(p_phone) <> ''
        AND l.dedupe_bucket = public.listing_dedupe_bucket(p_compound, p_type, p_bedrooms, '')
      )
    )
    AND COALESCE(l.bedrooms, 0) = COALESCE(p_bedrooms, 0)
    AND COALESCE(l.area_sqm, 0) > 0
    AND COALESCE(p_area, 0)  > 0
    AND l.area_sqm BETWEEN p_area * (1 - 0.03) AND p_area * (1 + 0.03)
    AND COALESCE(l.price, 0) > 0
    AND COALESCE(p_price, 0) > 0
    AND l.price BETWEEN p_price * (1 - 0.05) AND p_price * (1 + 0.05)
  ORDER BY l.source_tier_rank ASC, l.updated_at DESC;
$$;

COMMENT ON FUNCTION public.rpc_listing_duplicate_probe(TEXT, TEXT, INT, NUMERIC, NUMERIC, TEXT, TEXT) IS
  'Tolerant duplicate probe (migration 065): exact ±3% area / ±5% price windows on the (compound, unit type, bedrooms, normalized phone) bucket. Returns every match ranked by tier so the caller can decide override vs skip.';

GRANT EXECUTE ON FUNCTION public.rpc_listing_duplicate_probe(TEXT, TEXT, INT, NUMERIC, NUMERIC, TEXT, TEXT)
  TO anon, authenticated, service_role;

-- ─── 4. DB-level duplicate guard (the hard guarantee) ───────────────────────
-- Fires on INSERT only. UPDATEs are exempt so price corrections and owner
-- enrichment can move a row without being blocked by its own history.

CREATE OR REPLACE FUNCTION public.guard_listing_duplicate()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hit TEXT;
  v_hit_tier TEXT;
BEGIN
  IF NEW.dedupe_exempt THEN
    RETURN NEW;
  END IF;
  IF COALESCE(NEW.area_sqm, 0) <= 0 OR COALESCE(NEW.price, 0) <= 0 THEN
    RETURN NEW;  -- incomplete rows cannot be fingerprinted; review queue handles them
  END IF;

  SELECT l.id, l.source_tier INTO v_hit, v_hit_tier
  FROM public.listings l
  WHERE l.id IS DISTINCT FROM NEW.id
    AND l.dedupe_exempt = FALSE
    AND (
      l.dedupe_bucket = NEW.dedupe_bucket
      OR (
        public.norm_inventory_phone(NEW.owner_phone) <> ''
        AND l.dedupe_bucket = public.listing_dedupe_bucket(
              NEW.compound, NEW.property_type, NEW.bedrooms, ''
            )
      )
    )
    AND COALESCE(l.bedrooms, 0) = COALESCE(NEW.bedrooms, 0)
    AND COALESCE(l.area_sqm, 0) > 0
    AND l.area_sqm BETWEEN NEW.area_sqm * (1 - 0.03) AND NEW.area_sqm * (1 + 0.03)
    AND COALESCE(l.price, 0) > 0
    AND l.price BETWEEN NEW.price * (1 - 0.05) AND NEW.price * (1 + 0.05)
  ORDER BY l.source_tier_rank ASC
  LIMIT 1;

  IF v_hit IS NOT NULL THEN
    RAISE EXCEPTION
      'duplicate listing: candidate %% matches existing %% (tier %%, bucket %%)',
      NEW.code, v_hit, v_hit_tier, NEW.dedupe_bucket
      USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS listings_dedupe_guard ON public.listings;
CREATE TRIGGER listings_dedupe_guard
  BEFORE INSERT ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.guard_listing_duplicate();

-- ─── 5. Bucket maintenance ──────────────────────────────────────────────────
-- Rows written before this migration have no bucket. Backfill it, and keep it
-- correct forever via a trigger (the bucket depends on columns other workflows
-- still update).

UPDATE public.listings
   SET dedupe_bucket = public.listing_dedupe_bucket(
         compound, property_type, bedrooms, owner_phone
       )
 WHERE dedupe_bucket IS NULL;

CREATE INDEX IF NOT EXISTS idx_listings_dedupe_bucket
  ON public.listings (dedupe_bucket)
  WHERE dedupe_bucket IS NOT NULL AND dedupe_exempt = FALSE;

CREATE INDEX IF NOT EXISTS idx_listings_source_tier_updated
  ON public.listings (source_tier_rank, updated_at DESC)
  WHERE status = 'active';

CREATE OR REPLACE FUNCTION public.maintain_listing_dedupe_bucket()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.dedupe_bucket IS NULL
     OR (OLD.compound      IS DISTINCT FROM NEW.compound)
     OR (OLD.property_type IS DISTINCT FROM NEW.property_type)
     OR (OLD.bedrooms      IS DISTINCT FROM NEW.bedrooms)
     OR (OLD.owner_phone   IS DISTINCT FROM NEW.owner_phone) THEN
    NEW.dedupe_bucket := public.listing_dedupe_bucket(
      NEW.compound, NEW.property_type, NEW.bedrooms, NEW.owner_phone
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS listings_dedupe_bucket_maintain ON public.listings;
CREATE TRIGGER listings_dedupe_bucket_maintain
  BEFORE INSERT OR UPDATE OF compound, property_type, bedrooms, owner_phone
  ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.maintain_listing_dedupe_bucket();

-- Band index for the duplicate report. Deliberately NON-unique: a UNIQUE
-- index here would abort the migration on any project that already holds
-- legacy duplicates, and the BEFORE INSERT trigger above already guarantees
-- that no new duplicate can enter. Operators clean the backlog through
-- public.duplicate_listing_groups, which lists every within-tolerance group.
CREATE INDEX IF NOT EXISTS idx_listings_dedupe_band
  ON public.listings (
    public.listing_dedupe_band(
      compound, property_type, bedrooms, area_sqm, price, owner_phone
    )
  )
  WHERE dedupe_exempt = FALSE
    AND COALESCE(area_sqm, 0) > 0
    AND COALESCE(price, 0) > 0;

-- Duplicate backlog report: one row per within-tolerance group, oldest row
-- first. `keep_id` is the row a merge should target; the rest are candidates.
CREATE OR REPLACE VIEW public.duplicate_listing_groups AS
SELECT
  public.listing_dedupe_band(compound, property_type, bedrooms, area_sqm, price, owner_phone) AS band,
  count(*)                                              AS duplicates,
  min(created_at)                                       AS first_seen,
  (array_agg(id ORDER BY source_tier_rank ASC, created_at ASC))[1] AS keep_id,
  array_agg(id ORDER BY source_tier_rank ASC, created_at ASC)       AS member_ids,
  min(compound)                                         AS compound,
  min(property_type)                                    AS property_type,
  min(bedrooms)                                         AS bedrooms,
  round(avg(area_sqm))                                  AS area_sqm,
  round(avg(price))                                     AS price
FROM public.listings
WHERE dedupe_exempt = FALSE
  AND COALESCE(area_sqm, 0) > 0
  AND COALESCE(price, 0) > 0
GROUP BY 1
HAVING count(*) > 1;

COMMENT ON VIEW public.duplicate_listing_groups IS
  'Duplicate backlog (migration 065): within-tolerance groups that predate the dedupe guard. keep_id is the merge target.';

GRANT SELECT ON public.duplicate_listing_groups TO authenticated, service_role;

-- ─── 6. Tier backfill for pre-existing rows ─────────────────────────────────
-- Legacy rows keep their history but are classified by the live sourcing
-- signals already present (064 classifier). Rows that came from a broker
-- channel are NOT promoted to 'broker_top_50' — that label means "scored into
-- the current run's top 50", which no historical row has earned.

UPDATE public.listings
   SET source_tier = CASE
         WHEN public.listing_source_tier(owner_type, tag, source_channel, sync_source) = 1 THEN 'owner'
         WHEN public.listing_source_tier(owner_type, tag, source_channel, sync_source) = 2 THEN 'property_finder'
         ELSE 'legacy'
       END
 WHERE source_tier = 'legacy'
   AND (
     public.listing_source_tier(owner_type, tag, source_channel, sync_source) IN (1, 2)
   );

-- ─── 7. Ingestion run ledger ────────────────────────────────────────────────
-- One row per orchestrator run, plus per-tier counters. Every dry-run leaves a
-- trace here, which is what makes "what did the last run do?" answerable.

CREATE TABLE IF NOT EXISTS public.tier_ingest_runs (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mode               TEXT NOT NULL DEFAULT 'live',   -- 'live' | 'dry_run'
  status             TEXT NOT NULL DEFAULT 'running',-- running|completed|partial|failed
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at        TIMESTAMPTZ,
  trigger            TEXT,                            -- 'cron' | 'manual' | 'api'
  owner_fetched      INTEGER NOT NULL DEFAULT 0,
  owner_upserted     INTEGER NOT NULL DEFAULT 0,
  owner_merged       INTEGER NOT NULL DEFAULT 0,
  owner_skipped      INTEGER NOT NULL DEFAULT 0,
  pf_fetched         INTEGER NOT NULL DEFAULT 0,
  pf_inserted        INTEGER NOT NULL DEFAULT 0,
  pf_skipped_owner   INTEGER NOT NULL DEFAULT 0,
  pf_skipped_dupe    INTEGER NOT NULL DEFAULT 0,
  pf_errors          INTEGER NOT NULL DEFAULT 0,
  broker_fetched     INTEGER NOT NULL DEFAULT 0,
  broker_selected    INTEGER NOT NULL DEFAULT 0,
  broker_inserted    INTEGER NOT NULL DEFAULT 0,
  broker_skipped     INTEGER NOT NULL DEFAULT 0,
  broker_errors      INTEGER NOT NULL DEFAULT 0,
  warnings           JSONB NOT NULL DEFAULT '[]'::jsonb,
  report             JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_tier_ingest_runs_mode') THEN
    ALTER TABLE public.tier_ingest_runs
      ADD CONSTRAINT ck_tier_ingest_runs_mode CHECK (mode IN ('live', 'dry_run'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_tier_ingest_runs_status') THEN
    ALTER TABLE public.tier_ingest_runs
      ADD CONSTRAINT ck_tier_ingest_runs_status
      CHECK (status IN ('running', 'completed', 'partial', 'failed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tier_ingest_runs_started
  ON public.tier_ingest_runs (started_at DESC);

COMMENT ON TABLE public.tier_ingest_runs IS
  'Tier ingestion run ledger (migration 065): one row per 3-tier run with per-tier fetch/insert/merge/skip counters. Dry-runs are recorded too, with mode = dry_run.';

ALTER TABLE public.tier_ingest_runs ENABLE ROW LEVEL SECURITY;

-- Service role writes; staff reads through the authenticated role.
DROP POLICY IF EXISTS tier_ingest_runs_service_write ON public.tier_ingest_runs;
CREATE POLICY tier_ingest_runs_service_write ON public.tier_ingest_runs
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS tier_ingest_runs_staff_read ON public.tier_ingest_runs;
CREATE POLICY tier_ingest_runs_staff_read ON public.tier_ingest_runs
  FOR SELECT TO authenticated USING (true);

-- ─── 8. Tier summary view (admin + status report) ──────────────────────────

CREATE OR REPLACE VIEW public.inventory_tier_summary AS
SELECT
  source_tier,
  source_tier_rank,
  count(*)                                        AS units,
  count(*) FILTER (WHERE publish_status = 'PUBLISHABLE') AS publishable,
  count(*) FILTER (WHERE status = 'active')       AS active,
  round(avg(price_per_sqm), 0)                    AS avg_price_per_sqm,
  max(updated_at)                                 AS last_update
FROM public.listings
GROUP BY source_tier, source_tier_rank
ORDER BY source_tier_rank ASC;

COMMENT ON VIEW public.inventory_tier_summary IS
  'Per-tier inventory counts (migration 065): units, publishable, active, average price/m², last update.';

GRANT SELECT ON public.inventory_tier_summary TO authenticated, service_role;

-- ─── 9. rpc: tier-aware master feed ────────────────────────────────────────
-- The public /properties catalog keeps its own publication gate. This RPC is
-- the admin/API view that also exposes the tier so operators can see which
-- pipeline a unit came from without opening the row.

CREATE OR REPLACE FUNCTION public.rpc_inventory_by_tier(
  p_limit  INT DEFAULT 200,
  p_tier   TEXT DEFAULT NULL
)
RETURNS TABLE (
  id TEXT,
  code TEXT,
  compound TEXT,
  property_type TEXT,
  bedrooms INT,
  area_sqm NUMERIC,
  price NUMERIC,
  price_per_sqm NUMERIC,
  source_tier TEXT,
  source_tier_rank SMALLINT,
  status TEXT,
  publish_status TEXT,
  updated_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    l.id, l.code, l.compound, l.property_type, l.bedrooms, l.area_sqm,
    l.price, l.price_per_sqm, l.source_tier, l.source_tier_rank,
    l.status, l.publish_status, l.updated_at
  FROM public.listings l
  WHERE (p_tier IS NULL OR l.source_tier = p_tier)
  ORDER BY l.source_tier_rank ASC, l.updated_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
$$;

GRANT EXECUTE ON FUNCTION public.rpc_inventory_by_tier(INT, TEXT) TO authenticated, service_role;

-- ─── 10. Column comments ────────────────────────────────────────────────────

COMMENT ON COLUMN public.listings.source_tier IS
  'Ingestion tier (migration 065): owner (1) > property_finder (2) > broker_top_50 (3) > legacy (4). A higher tier always overrides a lower one for the same physical unit.';
COMMENT ON COLUMN public.listings.dedupe_bucket IS
  'md5(norm(compound)|norm(unit type)|bedrooms|norm(phone)) — coarse duplicate bucket indexed for the ±3%/±5% probe.';
COMMENT ON COLUMN public.listings.dedupe_exempt IS
  'Human-only escape hatch for genuinely distinct identical units. Never set by automation.';
