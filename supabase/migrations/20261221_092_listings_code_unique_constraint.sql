-- 20261221_092 — a real UNIQUE constraint on listings.code
--
-- `uq_listings_code` is a PARTIAL unique index:
--   CREATE UNIQUE INDEX uq_listings_code ON public.listings (code) WHERE code IS NOT NULL;
--
-- PostgREST's `upsert(rows, { onConflict: 'code' })` sends `ON CONFLICT (code)`
-- with no predicate, and Postgres refuses to use a partial index for that
-- inference: ERROR 42P10 "there is no unique or exclusion constraint matching
-- the ON CONFLICT specification". The batch insert therefore failed on its first
-- call in every ingest-tiers run on 2026-12-21, fell back to row-by-row inserts,
-- and those collided with the partial index - so the run reported
-- `written: 0, merged: 42, errors: 9` and wrote nothing, with HTTP 200.
--
-- A real constraint makes the conflict target legal. It is additive and
-- reversible, and it cannot fail on existing data: the partial index already
-- proves there are no duplicate non-null codes, and a plain UNIQUE constraint
-- allows the (3) rows whose code is NULL, exactly as the partial index did.
--
-- The partial index is left in place: it still serves the same lookups and
-- dropping an index is a production change with no upside tonight.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_listings_code_full'
      AND conrelid = 'public.listings'::regclass
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT uq_listings_code_full UNIQUE (code);
  END IF;
END $$;

COMMENT ON CONSTRAINT uq_listings_code_full ON public.listings IS
  'Full UNIQUE on code so PostgREST can target ON CONFLICT (code). The partial index uq_listings_code cannot be used for conflict inference (42P10). Added 2026-12-21.';
