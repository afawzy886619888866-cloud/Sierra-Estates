-- 159 — a unit does not publish on its photos alone: the bedroom count is a
--       publish condition, and a row that says PUBLISHABLE is judged too.
--
-- WHY (2026-12-28, owner decision the same morning)
--
--   "أي وحدة بتدخل بصورها ومواصفاتها كاملة، مش صور بس" — every unit comes in
--   with its photos AND its full specs, not photos alone. His words, and the
--   gate did not enforce the second half of them.
--
--   The gate of 18 December refused a row with no photo, no size, no price, no
--   reachable contact, no resolvable compound, or a title that is its own code.
--   A row with all of those and no bedroom count passed, and that is the shape
--   of the units a client reads as thin: 99 of the 182 rows on the public
--   surface on 2026-12-28 carried a photo, a size, a price, a compound and a
--   phone, and answered '?' to the bedroom box on their own detail page.
--
--   Property type stays where it was — a "describable" gap, not a refusal —
--   and that is deliberate. The master sheet, which is the reference everyone
--   is told to use, has no type column at all (its headers are Unit Code,
--   Advertiser Type, Deal Type, Compound, Price, Area, Bedrooms, Bathrooms,
--   Floor, Finishing, Furnishing, Contact Name, Phone, Phone (Last 7),
--   Availability, Description, Photo URLs, Duplicates Merged,
--   Last_Contact_Date, Next_Available_Date, Feedback_Status, Sourced_By,
--   Source_Group_Name, Market, Owner_Phone, Source Tab, Listed on PF), and the
--   sync has never written property_type. Making it a refusal would hold back
--   every sheet-sourced unit in the catalogue at once, which is the opposite of
--   what he asked for. The detail page falls back to "وحدة عقارية" and names
--   the compound, so a unit without a type still reads. When the sheet grows a
--   Type column, this becomes one more line here.
--
--   The bathroom count is NOT a condition either, for the same measured reason:
--   one row in four hundred on the sheet carries a bathroom count. A rule that
--   no row can satisfy is not a rule, it is a stopped pipeline.
--
--   A commercial unit is exempt from the bedroom condition: a shop has no
--   bedroom count, and holding one for a field it cannot have is the same
--   defect as blocking on a field the site does not use. No commercial unit is
--   in the catalogue today; the skip is there for the first one.
--
-- THE SECOND HOLE, AND WHY IT MATTERS MORE THAN THE FIRST
--
--   The trigger only judged a row that arrived as REVIEW_REQUIRED. Every writer
--   that said PUBLISHABLE — the master-sheet sync, the admin "verify" button,
--   the Property Finder approval route, a hand-run SQL statement — was never
--   asked the question at all. So the gate was a promotion step, not a publish
--   condition, and the spec rule would have been equally easy to walk around.
--   It judges PUBLISHABLE writes now, on the same conditions.
--
-- WHAT HAPPENS TO THE UNITS ALREADY LIVE AND THIN
--
--   Nothing. Not one publish_status is written by this file. The 99 rows (plus
--   the 3 missing only a type) keep their place on the site, because a rule
--   that arrives this evening may not empty a catalogue he is selling from. The
--   trigger re-judges a row when something writes to it, and when that row was
--   already PUBLISHABLE the verdict is written on it with
--   "grandfathered": true and the status is left alone — so the review queue
--   can show exactly what is missing from a live unit, and a person can fill it
--   in. The rule binds what comes in from now on.
--
--   The daily master-sheet sync touches every sheet row, so those verdicts land
--   on the next run without a separate backfill.

-- ── 1. the gate: the bedroom count joins the conditions ────────────────────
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
  -- PUBLISHABLE: his rule of 18 December, and the 28 December addition — a
  -- unit is on the site when it is a real, priced, photographed unit with a
  -- reachable contact, at a compound that exists, and it says how many bedrooms
  -- it has. Nothing about how it reads — except that the title may not be the
  -- unit's own code.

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

  -- BEDROOMS (2026-12-28). The spec a client asks for first, the one the card
  -- prints beside the area, and the one the detail page answers with '?'.
  -- Zero and null are the same answer here: nobody has said how many bedrooms
  -- this unit has.
  --
  -- A commercial unit is exempt: a shop has no bedroom count, so asking one for
  -- it would hold it back forever for a field it cannot have. None exists in the
  -- catalogue today (the live property types are apartment, villa, duplex,
  -- studio and townhouse); the skip is here so the first one he adds is not the
  -- way we find out.
  if coalesce(p_bedrooms,0) <= 0
     and coalesce(btrim(p_property_type),'') !~* '(commercial|office|retail|shop|administrative|مكتب|تجاري|محل)' then
    r := array_append(r, 'no bedroom count'); c := array_append(c,'no_bedrooms');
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

  -- DESCRIBABLE: a different question, asked by the reply path, never by the
  -- site. The bedroom count is asked in both places now — it refuses the
  -- publish and it still reads as a gap in a reply — so it stays here too.
  if coalesce(btrim(p_property_type),'') = '' then d := array_append(d, 'no property type'); end if;
  if coalesce(p_bedrooms,0) <= 0
     and coalesce(btrim(p_property_type),'') !~* '(commercial|office|retail|shop|administrative|مكتب|تجاري|محل)' then
    d := array_append(d, 'no bedroom count');
  end if;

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
  'One verdict per unit: is it a real, priced, photographed, contactable unit at a known compound, with a bedroom count, whose title is not its own code. Writes reasons, reason_codes and the describable verdict the reply path reads.';

-- ── 2. the trigger: a row that says PUBLISHABLE is judged too ──────────────
create or replace function public.listings_auto_publish()
returns trigger
language plpgsql
as $function$
declare
  g jsonb; s jsonb; ph text; marker text; price_is_new boolean; rejudge boolean;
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

    -- THE RULE BINDS WHAT COMES IN, NOT WHAT IS ALREADY OUT (2026-12-28).
    -- A writer that recomputes publish_status from scratch — the master-sheet
    -- sync, the bound Apps Script, anything that rebuilds a row from a source
    -- of record — sends REVIEW_REQUIRED for a live unit whose sheet row has no
    -- bedroom count. Without this branch that write would take a unit off the
    -- site for a condition that did not exist when it was published, which is
    -- the one outcome the owner ruled out. The grandfather is narrow on
    -- purpose: it holds only when the bedroom count is the *only* thing the
    -- gate objects to. A unit that has also lost its photo, its price or its
    -- compound is held like any other.
    if tg_op = 'UPDATE'
       and old.publish_status = 'PUBLISHABLE'
       and (g->'reasons') = '["no bedroom count"]'::jsonb then
      new.publish_status := 'PUBLISHABLE';
      new.publish_gate := g || jsonb_build_object('released_by','gate','grandfathered', true);
      insert into public.auto_publish_decisions (listing_id, unit_code, rule, detail, status_before, status_after)
      values (new.id, new.code, 'gate_refused_live', g, 'PUBLISHABLE', 'PUBLISHABLE');
      return new;
    end if;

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

  elsif new.publish_status = 'PUBLISHABLE' then
    -- A writer that claims the row is publishable is claiming the gate passed.
    -- Until 2026-12-28 nobody checked that claim: the master-sheet sync, the
    -- admin verify button, the Property Finder approval route and a hand-run
    -- statement all wrote PUBLISHABLE and the gate never ran. It runs now, and
    -- only when the answer could have changed — the daily sync rewrites
    -- last_sync_at on every row, and that is not a reason to re-judge 5,800 of
    -- them.
    if tg_op = 'INSERT' then
      rejudge := true;
    else
      rejudge :=
           old.publish_status is distinct from 'PUBLISHABLE'
        or old.publish_gate is null
        or old.img is distinct from new.img
        or old.images is distinct from new.images
        or old.compound is distinct from new.compound
        or old.area_sqm is distinct from new.area_sqm
        or old.bedrooms is distinct from new.bedrooms
        or old.price is distinct from new.price
        or old.deal_type is distinct from new.deal_type
        or old.property_type is distinct from new.property_type
        or old.title is distinct from new.title
        or old.owner_phone is distinct from new.owner_phone
        or old.broker_phone is distinct from new.broker_phone;
    end if;

    if rejudge then
      ph := public.listing_contact_phone(new.code, new.owner_phone, new.broker_phone, new.owner_id::text, new.owner_name, new.raw_data);

      g := public.listings_publish_gate(new.code, new.compound, new.area_sqm, new.price, new.deal_type, new.images, new.img,
        ph,
        exists (select 1 from public.listings d where d.code = new.code and d.id is distinct from new.id and d.status = 'active' and d.publish_status = 'PUBLISHABLE'),
        new.property_type, new.bedrooms, new.title);

      marker := public.listing_availability_marker(new.availability, new.description);
      if marker is not null then
        g := jsonb_set(g, '{reasons}', (g->'reasons') || to_jsonb(marker));
        g := jsonb_set(g, '{reason_codes}', (g->'reason_codes') || to_jsonb('sold_marker'::text));
        g := jsonb_set(g, '{eligible}', 'false'::jsonb);
      end if;

      if (g->'reasons') = '["duplicate code already live"]'::jsonb then
        new.publish_status := 'DUPLICATE_SUPPRESSED';
        new.publish_gate := g;
        insert into public.auto_publish_decisions (listing_id, unit_code, rule, detail, status_before, status_after)
        values (new.id, new.code, 'duplicate_suppressed', g, 'PUBLISHABLE', 'DUPLICATE_SUPPRESSED');
        return new;
      end if;

      if (g->>'eligible')::boolean then
        new.publish_gate := g || jsonb_build_object('released_by','gate');
      elsif tg_op = 'UPDATE' and old.publish_status = 'PUBLISHABLE' then
        -- Already live before the condition existed: it keeps its place. The
        -- refusal is written on the row so the review queue can show what is
        -- missing from a unit a client can see right now.
        new.publish_gate := g || jsonb_build_object('released_by','gate','grandfathered', true);
        insert into public.auto_publish_decisions (listing_id, unit_code, rule, detail, status_before, status_after)
        values (new.id, new.code, 'gate_refused_live', g, 'PUBLISHABLE', 'PUBLISHABLE');
      else
        new.publish_status := 'REVIEW_REQUIRED';
        new.publish_gate := g;
        insert into public.auto_publish_decisions (listing_id, unit_code, rule, detail, status_before, status_after)
        values (new.id, new.code, 'gate_refused', g, 'PUBLISHABLE', 'REVIEW_REQUIRED');
      end if;
    end if;
  end if;
  return new;
end $function$;

comment on function public.listings_auto_publish() is
  'Judges every row that claims to publish, not only the ones that ask to be reviewed. A row already PUBLISHABLE keeps its place and gets the refusal written on it with grandfathered = true; a new row that fails is held at REVIEW_REQUIRED.';

-- ── 3. nothing is re-judged by this file ──────────────────────────────────
-- No publish_status is written here, and no backfill runs. The rows that are
-- live and thin today keep their place; the next write to each of them records
-- the verdict. Re-judging them here would take roughly half the public surface
-- off the site in one statement, which is the one outcome he ruled out.
