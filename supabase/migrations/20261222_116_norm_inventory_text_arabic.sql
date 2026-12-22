-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222_116_norm_inventory_text_arabic.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- THE NORMALIZER COULD NOT READ ARABIC.
--
-- `public.norm_inventory_text` folded every run of characters that is not
-- `a-z0-9` to a space. Arabic letters are not `a-z`, so a compound written in
-- Arabic normalized to the empty string. `isFingerprintable` requires a
-- non-empty normalized compound, so such a row had no dedupe identity and the
-- ingest pipeline refused it outright. Measured 2026-12-22: the research
-- sweep's units (وايت ريزدنس, جولدن سكوير, النرجس الجديدة) were refused 2 of 2
-- with "no dedupe fingerprint" — the parenthesis empty, because compound, area
-- and price were all present and only the language was missing.
--
-- The class becomes "any letter or digit in any script". PostgreSQL's regular
-- expressions have no `\p{...}` escape (the first version of this migration was
-- refused with `invalid escape \ sequence`), so the SQL side uses the POSIX
-- class `[[:alnum:]]`, which is locale-aware and matches Arabic letters under
-- this database's UTF-8 collation. The TypeScript side uses `[^\p{L}\p{N}]+`.
-- The two are the same rule spelled in the two dialects, and the migration
-- proves the SQL one works before it is recorded: see the DO block below.
-- `packages/inventory-pipeline/src/normalize.ts` changes in the same pull
-- request, and `scripts/guards/r40-normalizer-parity.mjs` fails when the two
-- implementations disagree on a fixture set.
--
-- WHAT IT MOVES, MEASURED BEFORE APPLYING (read-only recompute over all 29,436
-- rows in `listings`, 2026-12-22):
--   • rows that change bucket: 42
--   • rows that newly share a bucket with a row they did not share one with
--     before (a new merge): 0
--   • Arabic-compound rows that become fingerprintable for the first time: 20
-- Zero new merges is what makes this safe: no two different units become the
-- same unit. The 42 are the same rows whose identity was previously empty.
--
-- Idempotent: the recompute only touches rows whose stored bucket differs from
-- the recomputed one, so a second run moves nothing.
-- ═══════════════════════════════════════════════════════════════════════════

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
              -- Latin accents fold as before. Arabic is not transliterated:
              -- the letters are kept, which is the whole point of this change.
              COALESCE(p, ''),
              'áàâäãåéèêëíìîïóòôöõúùûüçñÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑ',
              'aaaaaaeeeeiiiiooooouuuucnaaaaaaeeeeiiiiooooouuuucn'
            )
          ),
          '[^[:alnum:]]+', ' ', 'g'
        ),
        '\s+', ' ', 'g'
      ),
      ''
    ),
    ''
  ));
$$;

-- Prove it on the real strings before the ledger records this as applied. A
-- migration that changes an identity function and cannot show that an Arabic
-- compound survives it has not been tested, and "applied" would be a claim
-- nobody made good on.
DO $check$
DECLARE
  arabic TEXT := public.norm_inventory_text('وايت ريزدنس');
  latin  TEXT := public.norm_inventory_text('  Mountain   View  ');
BEGIN
  IF arabic IS NULL OR btrim(arabic) = '' THEN
    RAISE EXCEPTION 'norm_inventory_text still erases Arabic (got %); this database collation does not treat Arabic as alphanumeric, so the SQL class must be widened explicitly', arabic;
  END IF;
  IF latin <> 'mountain view' THEN
    RAISE EXCEPTION 'norm_inventory_text no longer folds Latin text as before (got %)', latin;
  END IF;
END
$check$;

COMMENT ON FUNCTION public.norm_inventory_text(TEXT) IS
  'Lowercase, fold Latin accents, collapse every run of non-letter/non-digit characters to one space. Keeps Arabic letters: a compound written in Arabic has an identity (2026-12-22, migration 116).';

GRANT EXECUTE ON FUNCTION public.norm_inventory_text(TEXT) TO anon, authenticated, service_role;

-- Recompute the stored bucket for the rows whose identity just changed.
--
-- SCOPE. Only a row whose compound carries a character outside printable ASCII
-- can have a different answer, because for pure-ASCII compounds the old and new
-- classes both keep exactly the letters and digits. Touching only those rows is
-- what makes this fit inside the Management API's statement timeout: the first
-- attempt recomputed all 29,436 rows and was cancelled with `57014 canceling
-- statement due to statement timeout`. `IS DISTINCT FROM` then keeps it a no-op
-- on a second run, so the whole migration is idempotent end to end.
UPDATE public.listings AS l
SET dedupe_bucket = public.listing_dedupe_bucket(
      l.compound,
      l.property_type,
      l.bedrooms,
      COALESCE(l.owner_phone, l.broker_phone)
    )
WHERE l.compound ~ '[^ -~]'
  AND l.dedupe_bucket IS DISTINCT FROM public.listing_dedupe_bucket(
      l.compound,
      l.property_type,
      l.bedrooms,
      COALESCE(l.owner_phone, l.broker_phone)
    );
