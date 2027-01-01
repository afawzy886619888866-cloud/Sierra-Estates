-- Migration 167: a broker source cannot publish as ours.
--
-- WHY (2026-12-31). The publish gate (public.listings_auto_publish) never looked
-- at where a row came from. So the day a broker-group message became a listings
-- row, it would have published exactly like an owner unit: same gate, same
-- storefront, with the broker's number sitting in owner_phone. Nothing blocked
-- that path; it was only unexplored, because broker-group messages stop at
-- public.broker_listings and none has ever been promoted.
--
-- The owner wants those broker units collected into the inventory, so the
-- promotion path is coming. This closes the hole before it opens: the gate now
-- asks where a row came from, in the one function that decides publication, and
-- refuses the sources that are somebody else's unit.
--
-- WHAT IT DOES NOT DO. It changes nothing a client sees today:
--   * a row that is already in front of clients keeps its place (the rule binds
--     what comes in, not what is already out — the same shape as migration 164);
--   * no row is rewritten, no row is deleted, no publish_to_client is flipped.
--
-- THE POLICY IS DATA, NOT A HARDCODED LIST, so it can be corrected without a
-- function change. Unknown sources fail closed: a source nobody has classified
-- cannot publish as ours until someone classifies it.
--
-- ON 'Broker Network' (12,430 rows, 7,358 of them already client-visible): that
-- is the business's own inventory category — the app reports it as "Broker
-- Network: 9,554" units alongside "Direct Owners: 1,832" — and it is the bulk of
-- the live storefront. It is marked may_publish = true here deliberately, so this
-- migration does not empty the site. Whether those units should keep publishing
-- is the owner's decision, not this migration's; the flag is one row to change.
--
-- Idempotent and additive. Applied by .github/workflows/deploy-supabase.yml.

-- READ THIS BEFORE CHANGING A ROW IN THIS TABLE (added 2026-12-31).
-- One source in it publishes a very large share of the live site:
-- 'Broker Network' covers 12,430 rows, 7,358 of which are in front of clients.
-- Flipping that row to false would take roughly three quarters of the storefront
-- off the site in one statement. Whether those units publish is a BUSINESS
-- DECISION for the owner, not a bug fix, and it is not a change a later reader
-- should make because the row looks like a switch that is pointing the wrong way.
-- The broker sources this migration actually closes - broker_group,
-- whatsapp_inbound_spy, broker, '' - have no live rows at all, which is why
-- closing them changes nothing a client sees.
create table if not exists public.publish_source_policy (
  source_channel text primary key,
  may_publish    boolean not null,
  reason         text    not null,
  updated_at     timestamptz not null default now()
);

comment on table public.publish_source_policy is
  'Which listing sources may reach a published state. Read by public.listings_auto_publish through listing_source_may_publish(). An unknown source is refused.';

alter table public.publish_source_policy enable row level security;
revoke all on public.publish_source_policy from anon;
revoke all on public.publish_source_policy from authenticated;
grant all on public.publish_source_policy to service_role;

drop policy if exists publish_source_policy_service_all on public.publish_source_policy;
create policy publish_source_policy_service_all
  on public.publish_source_policy
  for all
  to service_role
  using (true)
  with check (true);

insert into public.publish_source_policy (source_channel, may_publish, reason) values
  ('sheets',              true,  'the owner''s master sheet: his own inventory'),
  ('property-finder',     true,  'the agency feed the owner pays for'),
  ('manual',              true,  'a row a person created in the console'),
  ('apps-script',         true,  'the bound Apps Script writing the owner sheet'),
  -- 7,358 of these are client-visible today. BUSINESS DECISION, NOT A BUG:
  -- the owner decides whether they publish. Do not flip this row to tighten a
  -- gate; see the note above the table.
  ('Broker Network',      true,  'the business''s own broker-market inventory category; publishing these is the owner''s decision and is unchanged here'),
  ('whatsapp',            true,  'owner intake over WhatsApp'),
  ('broker_group',        false, 'a listing lifted out of a broker group: another broker''s unit, and its number is not ours to publish'),
  ('whatsapp_inbound_spy',false, 'the same broker-group intake under its older name'),
  ('broker',              false, 'a broker submission'),
  ('',                    false, 'no source recorded: nothing may claim to be ours without saying where it came from')
on conflict (source_channel) do update
  set may_publish = excluded.may_publish,
      reason      = excluded.reason,
      updated_at  = now();

/**
 * May a row from this source reach a published state? Unknown sources are refused.
 */
create or replace function public.listing_source_may_publish(p_source text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select may_publish from public.publish_source_policy where source_channel = coalesce(p_source, '')),
    false
  );
$$;

grant execute on function public.listing_source_may_publish(text) to service_role;
revoke all on function public.listing_source_may_publish(text) from anon, authenticated;

/**
 * The gate, with the source check first.
 *
 * Everything below the source block is migration 164's function, byte for byte:
 * the block is the only addition, and it runs before any branch can set
 * PUBLISHABLE.
 */
create or replace function public.listings_auto_publish()
returns trigger
language plpgsql
as $function$
declare
  g jsonb; s jsonb; ph text; marker text; price_is_new boolean; rejudge boolean;
  source_blocked boolean;
begin
  -- ── A BROKER SOURCE CANNOT PUBLISH AS OURS (2026-12-31) ──────────────────
  -- Checked before every other branch, so no route through this function can
  -- set PUBLISHABLE for a source the policy refuses. A row already in front of
  -- clients keeps its place: the rule binds what comes in, not what is already
  -- out, the same shape as the live-row rule below.
  source_blocked := not public.listing_source_may_publish(new.source_channel);
  if source_blocked then
    if tg_op = 'UPDATE' and coalesce(old.publish_to_client, false) then
      null;  -- already published: leave it exactly as it is
    else
      new.publish_to_client := false;
      new.publish_gate := coalesce(new.publish_gate, '{}'::jsonb) || jsonb_build_object(
        'eligible', false,
        'reasons', jsonb_build_array('source cannot publish as ours'),
        'reason_codes', jsonb_build_array('broker_source'),
        'source_channel', coalesce(new.source_channel, '')
      );
      if new.publish_status is distinct from 'REVIEW_REQUIRED' then
        insert into public.auto_publish_decisions (listing_id, unit_code, rule, detail, status_before, status_after)
        values (new.id, new.code, 'broker_source_held', new.publish_gate, new.publish_status, 'REVIEW_REQUIRED');
      end if;
      new.publish_status := 'REVIEW_REQUIRED';
      return new;
    end if;
  end if;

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
