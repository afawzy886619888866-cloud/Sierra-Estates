-- 126 — publish gate v2: the location condition resolves, the contact condition
--       reads every source of a phone, a unit marked sold stops, and a held unit
--       can be re-judged instead of waiting forever.
--
-- WHY
--   The gate introduced on 2026-12-18 (public.listings_publish_gate) decides
--   whether a unit may appear on the public site. Four defects were found:
--
--   1. LOCATION was a presence check. `coalesce(btrim(p_compound),'') = ''`
--      passed any non-empty string, so "Prime Location" and "For delicate
--      Cliental only !!!! Unimaginable $$$" satisfied a check named
--      "no compound". It now has to resolve to a compound that exists in
--      public.compounds: exact name, or a compound name contained in the
--      compound text ("Luxury Villa in Mivida" -> Mivida).
--
--   2. CONTACT was read from two columns only. Most held units that carry a
--      real photo have no phone in owner_phone/broker_phone, and some of them
--      do have one elsewhere: public.owners.primary_mobile through owner_id or
--      by exact owner_name, public.owner_listing_intakes.sender_phone for the
--      code, public.broker_listings.sender_phone for the code, or the WhatsApp
--      chat handle parked in raw_data->>'source_group'.
--      listing_contact_phone() reads all of them, in that order.
--
--   3. AVAILABILITY was not read at all. A unit whose text says "اتباعت"
--      (sold) kept its verdict because availability is free text and nothing
--      parsed it. listing_availability_marker() parses it and the trigger
--      holds the unit.
--
--   4. STRUCTURAL: the trigger only re-judges a row when something writes to
--      it, so a unit held under an older gate stays held forever.
--      promote_held_units() re-runs the same decision over every held row that
--      carries a photo; the trigger keeps judging every new write.
--
-- WHAT IS NOT CHANGED, ON PURPOSE
--   * Photo (>= 1 real http(s) URL) and price (positive, not the 5000000
--     placeholder, sane scale for the deal type) remain hard conditions.
--     Nothing goes live without a photo and a price.
--   * The contact condition still requires a reachable, usable number. Whether
--     the public site keeps requiring an owner contact at all is a product
--     decision that belongs to Ahmed, not to this migration.
--   * The classification guard is untouched: `describable` is a separate
--     verdict for the reply path and still gates nothing.
--   * Automated ingest cannot publish a unit that fails any condition. The
--     only rows this can move to PUBLISHABLE are rows that pass every check.
--
-- RECORD, NOT A RE-RUN
--   This file records what was applied to project tyubilswpgmyjiaiyogh by hand
--   on 2026-12-23, because the deploy chain was blocked at the 20261120_052
--   checksum drift. The repo numbers 124 and 125 were taken while this was
--   being written (viewings lead FK, mutation log), so the publish gate takes 126. The five function bodies below are the live definitions
--   read back from pg_proc after that apply (md5 of each body checked against
--   the database). Every statement is `create or replace` or guarded, so a
--   later run of this file is a no-op that produces the identical functions.
--   Its ledger row in public.schema_migrations carries the checksum of this
--   file.

-- ── 1. one phone resolver, every source ────────────────────────────────────
create or replace function public.listing_contact_phone(
  p_code text,
  p_owner_phone text,
  p_broker_phone text,
  p_owner_id text,
  p_owner_name text,
  p_raw jsonb
) returns text
language plpgsql
stable
as $function$
declare
  cand text;
begin
  -- 1. the columns the unit was stored with
  cand := nullif(btrim(coalesce(p_owner_phone,'')),'');
  if cand is not null then return cand; end if;
  cand := nullif(btrim(coalesce(p_broker_phone,'')),'');
  if cand is not null then return cand; end if;

  -- 2. the owner register, through owner_id
  if coalesce(p_owner_id,'') <> '' then
    select nullif(btrim(o.primary_mobile),'') into cand
    from public.owners o where o.id = p_owner_id limit 1;
    if cand is not null then return cand; end if;
  end if;

  -- 3. the intake that created the unit, and the broker message it came from
  if coalesce(p_code,'') <> '' then
    select nullif(btrim(i.sender_phone),'') into cand
    from public.owner_listing_intakes i
    where i.listing_code = p_code and coalesce(btrim(i.sender_phone),'') <> ''
    order by i.created_at desc limit 1;
    if cand is not null then return cand; end if;

    select nullif(btrim(b.sender_phone),'') into cand
    from public.broker_listings b
    where b.canonical_listing_id = p_code and coalesce(btrim(b.sender_phone),'') <> ''
    order by b.created_at desc limit 1;
    if cand is not null then return cand; end if;
  end if;

  -- 4. the owner register again, by name: many ingested units carry the
  --    owner's name but never the owner_id that would have linked them.
  if coalesce(btrim(p_owner_name),'') <> '' then
    select nullif(btrim(o.primary_mobile),'') into cand
    from public.owners o
    where lower(btrim(o.owner_name)) = lower(btrim(p_owner_name))
      and coalesce(btrim(o.primary_mobile),'') <> ''
    order by o.last_sync_at desc nulls last
    limit 1;
    if cand is not null then return cand; end if;
  end if;

  -- 5. the WhatsApp / Telegram chat the unit arrived from
  cand := (regexp_match(coalesce(p_raw->>'source_group',''), '(\+?[0-9][0-9 ()-]{7,})'))[1];
  return cand;
end $function$;

comment on function public.listing_contact_phone(text,text,text,text,text,jsonb) is
  'The reachable phone for a unit: owner/broker columns, the owners register by id and by name, the intake that created it, or the source chat handle. Returns the first source that has one. The gate still judges whether it is usable.';

-- ── 2. availability is free text; parse the one state that matters ─────────
create or replace function public.listing_availability_marker(
  p_availability text,
  p_description text
) returns text
language sql
immutable
as $function$
  select case
    when coalesce(p_availability,'') ~ 'اتباعت|اتباع|تم البيع|مباع|تم التأجير|تم الايجار'
      or coalesce(p_description,'') ~ 'اتباعت|تم البيع|مباع|تم التأجير'
      or coalesce(p_availability,'') ~* '\m(sold|rented|withdrawn)\M'
      or coalesce(p_description,'') ~* '\m(sold|withdrawn)\M'
    then 'marked sold or withdrawn in the unit text'
    else null
  end;
$function$;

comment on function public.listing_availability_marker(text,text) is
  'Returns a reason when the free-text availability/description says the unit is sold or withdrawn, else null. A unit marked sold is not on the market, whatever its status column says.';

-- ── 3. the gate ────────────────────────────────────────────────────────────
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
  p_bedrooms integer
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
begin
  -- PUBLISHABLE: his rule of 18 December. A unit is on the site when it is a
  -- real, priced, photographed unit with a reachable contact, at a compound
  -- that exists. Nothing about how it reads.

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

-- ── 4. the trigger: one decision, the reason written on the row ────────────
create or replace function public.listings_auto_publish()
returns trigger
language plpgsql
as $function$
declare
  g jsonb; s jsonb; ph text; marker text;
begin
  if new.publish_status = 'REVIEW_REQUIRED' then
    s := public.price_scale_guard(new.price, new.deal_type, new.area_sqm, new.compound);
    if s->>'action' = 'rescale' then
      new.price := (s->>'new_price')::numeric;
      new.raw_data := coalesce(new.raw_data,'{}'::jsonb) || jsonb_build_object('price_scale_guard', s || jsonb_build_object('at', now(), 'by','ingest price-scale guard'));
    elsif s->>'action' = 'flag' then
      new.raw_data := coalesce(new.raw_data,'{}'::jsonb) || jsonb_build_object('price_scale_guard', s || jsonb_build_object('at', now(), 'by','ingest price-scale guard'));
    end if;

    ph := public.listing_contact_phone(new.code, new.owner_phone, new.broker_phone, new.owner_id::text, new.owner_name, new.raw_data);

    g := public.listings_publish_gate(new.code, new.compound, new.area_sqm, new.price, new.deal_type, new.images, new.img,
      ph,
      exists (select 1 from public.listings d where d.code = new.code and d.id is distinct from new.id and d.status = 'active' and d.publish_status = 'PUBLISHABLE'),
      new.property_type, new.bedrooms);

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

-- The trigger itself. It was created by hand with the first version of the
-- gate and has never had a migration file; guarded so a fresh database gets it
-- and a database that already has it is left alone.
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

-- ── 5. the sweep: a held row is re-judged, not left behind ─────────────────
create or replace function public.promote_held_units(p_limit integer default 500)
returns jsonb
language plpgsql
security definer
as $function$
declare
  before_pub int;
  after_pub int;
  examined int := 0;
begin
  select count(*) into before_pub
  from public.listings
  where status in ('active','available') and publish_status = 'PUBLISHABLE';

  -- Touch only the rows that could ever reach the surface: held, still on the
  -- market in the status column, and carrying a real photo. The BEFORE UPDATE
  -- trigger re-runs the one decision above; nothing is promoted here.
  with touched as (
    update public.listings l
       set publish_gate = l.publish_gate
     where l.publish_status = 'REVIEW_REQUIRED'
       and l.status in ('active','available','pending','pending_verification')
       and (coalesce(l.img,'') ~* '^https?://'
            or exists (select 1 from unnest(coalesce(l.images,array[]::text[])) u where u ~* '^https?://'))
       and l.id in (
         select id from public.listings
         where publish_status = 'REVIEW_REQUIRED'
           and status in ('active','available','pending','pending_verification')
           and (coalesce(img,'') ~* '^https?://'
                or exists (select 1 from unnest(coalesce(images,array[]::text[])) u where u ~* '^https?://'))
         order by created_at
         limit coalesce(p_limit, 500)
       )
    returning 1
  )
  select count(*) into examined from touched;

  select count(*) into after_pub
  from public.listings
  where status in ('active','available') and publish_status = 'PUBLISHABLE';

  return jsonb_build_object(
    'examined', examined,
    'published_before', before_pub,
    'published_after', after_pub,
    'promoted', after_pub - before_pub,
    'at', now());
end $function$;

comment on function public.promote_held_units(integer) is
  'Re-judges held units that carry a photo by touching them, so the auto-publish trigger re-runs the gate. Returns examined / published_before / published_after / promoted. Safe to run repeatedly.';
