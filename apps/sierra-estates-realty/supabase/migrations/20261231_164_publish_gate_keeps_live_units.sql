-- 163 - a live unit keeps its place through a source-of-record re-sync.
--
-- WHY (2026-12-31). The inventory snapshot has failed every night since 29 Dec
-- at its own floor ("only 75 units have a photo (< 100)"). The photo test is
-- not the cause: listingPhotoLinks accepts every R2 URL (0 of 2,491 map values
-- rejected, checked against the real function). The cause is 159's narrow
-- grandfather: a live row was held only when the bedroom count was the ONLY
-- objection, so the master-sheet sync demoted live units that were also missing
-- an owner contact or carrying a code-shaped title.
--
-- WHAT THIS CHANGES. One condition. A row that was already live keeps
-- PUBLISHABLE unless its gate verdict names price, compound, contact, a
-- duplicate live code, or the sold/rented marker. The verdict is still written
-- on the row, so the review queue still shows what each live unit is missing.
-- The gate still refuses every new row exactly as before.
--
-- THE ONE-TIME RELEASE at the end re-publishes the rows the old branch demoted
-- while they were live, under the same rule: client-published, active, and no
-- blocking reason in the verdict. It is written out so it can be read and
-- counted on its own.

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
    -- A LIVE ROW KEEPS ITS PLACE UNLESS IT FAILS THE OWNER'S THREE (2026-12-31).
    -- 159 held a live row only when the bedroom count was the sole objection, so
    -- the nightly sync demoted live units that also had no owner contact or a
    -- code-shaped title: 1,938 gate_refused decisions since 28 Dec, the
    -- storefront down from 181 to 75. The owner's standard, in his words: what
    -- matters on a listing is the price, the compound and a phone number; area
    -- is not a problem. Bedroom count and a code-shaped title are cosmetic and
    -- must not pull a live listing off the site. A live row with no reachable
    -- contact stays held: a listing nobody can call is not a listing.
    --
    -- BLOCKING (a live row is held anyway): price, compound, contact, duplicate
    -- code already live, and the sold/rented marker. Everything else - bedroom
    -- count, title, size, photo - is recorded on the row and does not demote it.
    if tg_op = 'UPDATE'
       and old.publish_status = 'PUBLISHABLE'
       and old.status in ('active', 'available')
       and not ((g->'reason_codes') ?| array[
             'no_code','no_compound','compound_unresolved',
             'no_price','placeholder_price','price_scale_sale','price_scale_rent',
             'no_contact','placeholder_contact','repeated_contact','unusable_contact',
             'duplicate_live','sold_marker']) then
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

-- -- the one-time release of the rows 159 demoted while they were live ---------
-- Run order on 2026-12-31: this file, then the contact backfill
-- (ops/phone/backfill-listing-contacts-from-master-sheet.sql), then this
-- release statement again - a row that was held only for a missing contact
-- becomes releasable once the number lands, and its stored verdict is stale
-- until the row is re-judged. The re-judge is the no-op UPDATE below.
-- Only rows a client could see before the demotion (publish_to_client true, unit
-- still active) whose verdict carries no blocking reason. Their gate verdict is
-- left on the row; only the publish status comes back.
-- THE TRIGGER IS OFF FOR THIS STATEMENT, ON PURPOSE. A BEFORE UPDATE trigger
-- that judges PUBLISHABLE writes would demote each row straight back: it holds
-- a live row only when the OLD row was already PUBLISHABLE, and these rows are
-- REVIEW_REQUIRED. The transaction restores the trigger; if the statement
-- fails, the disable rolls back with it.
-- re-judge the rows whose verdict changed under them (a backfilled contact).
update public.listings
   set updated_at = now()
 where raw_data->'phone_backfill' is not null
   and status = 'active'
   and publish_status = 'REVIEW_REQUIRED'
   and publish_to_client is true;

begin;
alter table public.listings disable trigger zz_listings_auto_publish;

update public.listings
   set publish_status = 'PUBLISHABLE',
       publish_gate = coalesce(publish_gate, '{}'::jsonb)
         || jsonb_build_object('released_by', 'migration_163', 'grandfathered', true, 'released_at', now())
 where status = 'active'
   and publish_status = 'REVIEW_REQUIRED'
   and publish_to_client is true
   and not ((publish_gate->'reason_codes') ?| array[
         'no_code','no_compound','compound_unresolved',
         'no_price','placeholder_price','price_scale_sale','price_scale_rent',
         'no_contact','placeholder_contact','repeated_contact','unusable_contact',
         'duplicate_live','sold_marker']);

alter table public.listings enable trigger zz_listings_auto_publish;
commit;
