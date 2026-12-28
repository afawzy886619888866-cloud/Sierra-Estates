-- 154 — the public title may not be the unit code, and a re-judge may not
--       rewrite a price.
--
-- WHY (2026-12-26, reported on the live site)
--
--   1. TITLE. 21 of the first 25 rows on /api/listings carried a title of the
--      form "<compound> - <its own code>": "Al Rehab - REH-S-2104",
--      "Eastown - ETH93", "Madinaty - MAD-S-2279", "Al Rehab - FP-25R-11.5M".
--      Checked against the detail endpoint (05dce7b4-476e-4521-92bc-b78990e8e969
--      answers title "Al Rehab - REH-S-2104", code REH-S-2104), it is the row's
--      stored title, not a display fallback in the feed. A client reading the
--      site is shown our internal code where a description belongs.
--
--      The gate judged photo, price, contact, compound, availability and
--      duplicates, and never looked at the title at all. It looks now, beside
--      the photo condition, and writes the refusal on the row the same way it
--      writes every other one: reason "title is the unit code, not a
--      description", code "title_is_code". The title itself is not edited:
--      a row that says its own code stays refused until someone writes it a
--      real title.
--
--   2. A RE-JUDGE MUST NOT REWRITE A PRICE. The trigger runs
--      public.price_scale_guard() before the gate and, when the guard answers
--      'rescale', replaces new.price with its own number. That is right at
--      ingest and wrong on a re-judge: promote_held_units() and the sweep at
--      the bottom of this file touch a row to ask the gate a question, and a
--      touch that leaves the price alone must not move it. So the guard runs
--      when the price is new — an INSERT, or an UPDATE that changes price — and
--      not otherwise. Without that, holding the 8 EGP rent below would have
--      repriced it instead of refusing it, and the row would have stayed live
--      under a price no person chose.
--
-- THE ROWS ALREADY ON THE SITE — THE RENT FLOOR ONLY, FOR NOW
--   The trigger only judges a row when something writes to it, so a row that
--   was PUBLISHABLE before a condition existed keeps its verdict forever.
--
--   Only the rent floor is re-judged here: the impossible rents come off the
--   public surface tonight, because a unit advertised at 8 EGP a month is the
--   part a client reads as broken. It costs a handful of rows.
--
--   The TITLE condition is NOT re-judged, on purpose. Roughly four in five of
--   the published rows carry the code as their title, so holding them would
--   take the site from 181 units to a few dozen on a Saturday evening — worse
--   for him than the defect. Those rows are held by the gate from now on but
--   keep their place until their titles are written: the backfill proposes a
--   real title from stored fields only, he approves the shape, and only then
--   are the titles written and the rows re-judged. Nothing here is deleted and
--   no title and no price is edited by hand. The sweep is idempotent: it only
--   looks at rows that are PUBLISHABLE, so a second run examines nothing.
--
-- WHAT IS NOT CHANGED, ON PURPOSE
--   * The rent band (1000 to 5,000,000 EGP) already refuses a rent below a
--     floor, so the 8 EGP rent is held by the gate as it stands. R32's hole was
--     at the write path — packages/db/lib/price-sanity.ts — and is fixed there
--     in the same change, with the same 1000 EGP floor so the two stages
--     cannot disagree.
--   * Photo, price, contact, compound, availability and the duplicate rule are
--     untouched. Nothing here publishes anything: the only status this file
--     writes is REVIEW_REQUIRED.
--   * The old 11-argument signature of listings_publish_gate() is dropped
--     rather than left beside the new one. Two versions of the gate is two
--     answers to one question, and an 11-argument caller would judge a row
--     without the title condition and never say so.

-- ── 1. the gate learns the title ───────────────────────────────────────────
create or replace function public.listings_publish_gate(
  p_code text,
  p_compound text,
  p_area numeric,
  p_price numeric,
  p_deal text,
  p_images text[],
  p_img text,
  p_phone text,
  p_dupe boolean,
  p_property_type text,
  p_bedrooms integer,
  p_title text default null
) returns jsonb
language plpgsql
stable
as $function$
declare
  r text[] := array[]::text[];   -- publish reasons (his rule)
  c text[] := array[]::text[];   -- machine codes, same order
  d text[] := array[]::text[];   -- describable reasons (reply path only)
  ph text;
  loc text;
  hit text;
  t text;
  k text;
begin
  -- PUBLISHABLE: his rule of 18 December. A unit is on the site when it is a
  -- real, priced, photographed unit with a reachable contact, at a compound
  -- that exists. Nothing about how it reads — except that the title may not be
  -- the unit's own code (2026-12-26, below).

  if coalesce(btrim(p_code),'') = '' then
    r := array_append(r, 'no unit code'); c := array_append(c,'no_code');
  end if;

  -- LOCATION: must resolve to a compound that exists. Not "non-empty".
  loc := btrim(coalesce(p_compound,''));
  if loc = '' then
    r := array_append(r, 'no compound'); c := array_append(c,'no_compound');
  else
    select cm.name into hit
    from public.compounds cm
    where lower(btrim(cm.name)) = lower(loc)
       or loc ilike '%' || cm.name || '%'
    order by (lower(btrim(cm.name)) = lower(loc)) desc, length(cm.name) desc
    limit 1;
    if hit is null then
      r := array_append(r, 'compound does not resolve to a known compound');
      c := array_append(c,'compound_unresolved');
    end if;
  end if;

  if coalesce(p_area,0) <= 0 then
    r := array_append(r, 'no size'); c := array_append(c,'no_size');
  end if;

  if coalesce(p_price,0) <= 0 then
    r := array_append(r, 'no price'); c := array_append(c,'no_price');
  elsif p_price = 5000000 then
    r := array_append(r, 'placeholder price 5000000'); c := array_append(c,'placeholder_price');
  elsif lower(coalesce(p_deal,'')) in ('sale','resale') and p_price < 1000000 then
    r := array_append(r, 'rent-scale price on a sale row'); c := array_append(c,'price_scale_sale');
  elsif lower(coalesce(p_deal,'')) = 'rent' and (p_price < 1000 or p_price > 5000000) then
    r := array_append(r, 'rent price outside 1000-5000000'); c := array_append(c,'price_scale_rent');
  end if;

  if not (coalesce(p_img,'') ~* '^https?://')
     and not exists (select 1 from unnest(coalesce(p_images,array[]::text[])) u where u ~* '^https?://') then
    r := array_append(r, 'no real photo'); c := array_append(c,'no_photo');
  end if;

  -- TITLE: the unit's own code is not a title (2026-12-26). A row titled
  -- "<something> - <its own code>" shows the client the code we file the unit
  -- under, which describes nothing and reads as a data dump. Checked on the
  -- last " - " segment only, so a real title that happens to contain a dash
  -- ("Villa - 5th settlement, Mivida") is untouched. Case and surrounding
  -- space are ignored, because the title and the code are typed by different
  -- hands.
  t := lower(btrim(coalesce(p_title,'')));
  k := lower(btrim(coalesce(p_code,'')));
  if t <> '' and k <> ''
     and length(t) > length(k) + 3
     and right(t, length(k) + 3) = ' - ' || k then
    r := array_append(r, 'title is the unit code, not a description');
    c := array_append(c,'title_is_code');
  end if;

  ph := regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
  if ph ~ '^20[0-9]{10}$' then ph := '0' || substr(ph,3);
  elsif ph ~ '^1[0-2][0-9]{8}$' then ph := '0' || ph;
  end if;
  if ph = '' then
    r := array_append(r, 'no owner contact'); c := array_append(c,'no_contact');
  elsif ph in ('01020030040','01223456789','01112345678','01001234567','01555515501','01111111111','01000000000','01200000000','01011111111') then
    r := array_append(r, 'owner contact is a placeholder'); c := array_append(c,'placeholder_contact');
  elsif substr(ph,4) ~ '^(.)\1{6,}$' then
    r := array_append(r, 'owner contact is a repeated digit run'); c := array_append(c,'repeated_contact');
  elsif not (ph ~ '^01[0-2][0-9]{8}$' or ph ~ '^0[2-9][0-9]{7,8}$') then
    r := array_append(r, 'owner contact is not a usable number'); c := array_append(c,'unusable_contact');
  end if;

  if coalesce(p_dupe,false) then
    r := array_append(r, 'duplicate code already live'); c := array_append(c,'duplicate_live');
  end if;

  -- DESCRIBABLE: a different question, asked by the reply path, never by the site.
  if coalesce(btrim(p_property_type),'') = '' then d := array_append(d, 'no property type'); end if;
  if coalesce(p_bedrooms,0) <= 0 then d := array_append(d, 'no bedroom count'); end if;

  return jsonb_build_object(
    'eligible', coalesce(array_length(r,1),0) = 0,
    'reasons', to_jsonb(r),
    'reason_codes', to_jsonb(c),
    'describable', coalesce(array_length(d,1),0) = 0,
    'describable_reasons', to_jsonb(d),
    'location_resolved', hit,
    'checked_at', now());
end $function$;

comment on function public.listings_publish_gate(text,text,numeric,numeric,text,text[],text,text,boolean,text,integer,text) is
  'One verdict per unit: is it a real, priced, photographed, contactable unit at a known compound whose title is not its own code. Writes reasons, reason_codes and the describable verdict the reply path reads.';

-- ── 2. the trigger: one decision, the reason written on the row ────────────
create or replace function public.listings_auto_publish()
returns trigger
language plpgsql
as $function$
declare
  g jsonb; s jsonb; ph text; marker text; price_is_new boolean;
begin
  if new.publish_status = 'REVIEW_REQUIRED' then
    -- The price-scale guard corrects a price at ingest. It does not run on a
    -- re-judge: touching a row to ask the gate a question must not rewrite the
    -- number the gate is asked about (2026-12-26).
    if tg_op = 'INSERT' then
      price_is_new := true;
    else
      price_is_new := old.price is distinct from new.price;
    end if;

    if price_is_new then
      s := public.price_scale_guard(new.price, new.deal_type, new.area_sqm, new.compound);
      if s->>'action' = 'rescale' then
        new.price := (s->>'new_price')::numeric;
        new.raw_data := coalesce(new.raw_data,'{}'::jsonb) || jsonb_build_object('price_scale_guard', s || jsonb_build_object('at', now(), 'by','ingest price-scale guard'));
      elsif s->>'action' = 'flag' then
        new.raw_data := coalesce(new.raw_data,'{}'::jsonb) || jsonb_build_object('price_scale_guard', s || jsonb_build_object('at', now(), 'by','ingest price-scale guard'));
      end if;
    end if;

    ph := public.listing_contact_phone(new.code, new.owner_phone, new.broker_phone, new.owner_id::text, new.owner_name, new.raw_data);

    g := public.listings_publish_gate(new.code, new.compound, new.area_sqm, new.price, new.deal_type, new.images, new.img,
      ph,
      exists (select 1 from public.listings d where d.code = new.code and d.id is distinct from new.id and d.status = 'active' and d.publish_status = 'PUBLISHABLE'),
      new.property_type, new.bedrooms, new.title);

    -- availability is free text; a unit that says it is sold is not for sale
    marker := public.listing_availability_marker(new.availability, new.description);
    if marker is not null then
      g := jsonb_set(g, '{reasons}', (g->'reasons') || to_jsonb(marker));
      g := jsonb_set(g, '{reason_codes}', (g->'reason_codes') || to_jsonb('sold_marker'::text));
      g := jsonb_set(g, '{eligible}', 'false'::jsonb);
    end if;

    new.publish_gate := g;

    if (g->'reasons') = '["duplicate code already live"]'::jsonb then
      new.publish_status := 'DUPLICATE_SUPPRESSED';
      insert into public.auto_publish_decisions (listing_id, unit_code, rule, detail, status_before, status_after)
      values (new.id, new.code, 'duplicate_suppressed', g, 'REVIEW_REQUIRED', 'DUPLICATE_SUPPRESSED');
      return new;
    end if;

    if (g->>'eligible')::boolean then
      new.publish_status := 'PUBLISHABLE';
      new.published_at := coalesce(new.published_at, now());
      new.publish_to_client := true;
      new.publish_gate := g || jsonb_build_object('released_by','gate');
      if new.status in ('pending','available','pending_verification') then new.status := 'active'; end if;
      insert into public.auto_publish_decisions (listing_id, unit_code, rule, detail, status_before, status_after)
      values (new.id, new.code, 'gate_released', g, 'REVIEW_REQUIRED', 'PUBLISHABLE');
    end if;
  end if;
  return new;
end $function$;

-- The trigger itself: created by hand with the first gate, guarded here so a
-- fresh database gets it and a database that already has it is left alone.
do $do$
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.listings'::regclass
      and tgname = 'zz_listings_auto_publish'
  ) then
    create trigger zz_listings_auto_publish
      before insert or update on public.listings
      for each row execute function public.listings_auto_publish();
  end if;
end $do$;

-- ── 3. one gate, one signature ─────────────────────────────────────────────
-- The 11-argument version judged a row without its title. Dropped, not kept as
-- a wrapper: a caller that still asks the old question must fail loudly rather
-- than pass a row the new condition would refuse.
drop function if exists public.listings_publish_gate(text,text,numeric,numeric,text,text[],text,text,boolean,text,integer);

-- ── 4. the impossible rents, re-judged once ───────────────────────────────
do $do$
declare
  n_rent int := 0;
begin
  with touched as (
    update public.listings l
       set publish_status = 'REVIEW_REQUIRED'
     where l.publish_status = 'PUBLISHABLE'
       and lower(coalesce(l.deal_type,'')) = 'rent'
       and coalesce(l.price,0) > 0
       and l.price < 1000
    returning 1
  )
  select count(*) into n_rent from touched;

  raise notice '154: re-judged % rent-below-floor row(s); rows that pass came back PUBLISHABLE through the gate', n_rent;
end $do$;
