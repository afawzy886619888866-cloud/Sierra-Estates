-- 155 — promote_listings() asks the gate the question the gate now takes.
--
-- WHY
--   public.promote_listings() is the sweep that re-judges held units outside the
--   trigger: it calls public.listings_publish_gate() directly and writes the
--   verdict back. Its body calls the gate with NINE arguments — code, compound,
--   area, price, deal, images, img, phone, duplicate — which was the gate's
--   shape before migration 126 added property_type and bedrooms (eleven) and
--   before 154 added title (twelve).
--
--   Read back from the live catalog on 2026-12-26 (pg_proc, public schema):
--   listings_publish_gate exists with twelve arguments only, and the two
--   functions whose bodies mention it are listings_auto_publish and
--   promote_listings. So promote_listings has been unable to run since 126 was
--   applied on 2026-12-23 — it would raise "function does not exist" — and 154
--   would not have fixed it, because it would still be calling the old shape.
--   Nothing in the repository calls it and no cron job runs it, so it has not
--   been failing in anyone's face; it is a tool that stopped working quietly,
--   which is worse.
--
-- WHAT THIS DOES
--   Replaces the body with the same sweep, calling the gate the way the trigger
--   does: property_type, bedrooms and title included, and the phone resolved by
--   public.listing_contact_phone() — the same resolver the trigger uses — rather
--   than the two columns the old body read. The rest is unchanged: it examines
--   rows that are REVIEW_REQUIRED, promotes the ones the gate releases, writes
--   the verdict on every row it examines, and returns
--   (benchmarks refreshed, promoted, held). The OUT column names are the ones
--   the live function already had — benchmarks / promoted / blocked — because
--   create or replace cannot change a function's return type, and the first
--   run of this file failed on exactly that (42P13: "cannot change return type
--   of existing function. Row type defined by OUT parameters is different").
--   The file was never recorded in the ledger, so it is corrected here rather
--   than replaced by a second migration.
--
--   It does NOT run here. Nothing is promoted by this migration; the function is
--   only made callable again.

create or replace function public.promote_listings()
returns table(benchmarks integer, promoted integer, blocked integer)
language plpgsql
as $function$
declare
  nb int;
  np int;
  nbl int;
begin
  nb := public.refresh_compound_benchmarks();

  with live as (
    select distinct code
      from public.listings
     where status = 'active'
       and publish_status = 'PUBLISHABLE'
       and nullif(btrim(code),'') is not null
  ), g as (
    select l2.id,
           public.listings_publish_gate(
             l2.code, l2.compound, l2.area_sqm, l2.price, l2.deal_type,
             l2.images, l2.img,
             public.listing_contact_phone(l2.code, l2.owner_phone, l2.broker_phone,
                                          l2.owner_id::text, l2.owner_name, l2.raw_data),
             (l2.code in (select code from live)),
             l2.property_type, l2.bedrooms, l2.title
           ) as gate
      from public.listings l2
     where l2.publish_status = 'REVIEW_REQUIRED'
  ), u as (
    update public.listings l
       set publish_gate = g.gate,
           publish_status = case when (g.gate->>'eligible')::boolean then 'PUBLISHABLE' else l.publish_status end,
           published_at = case when (g.gate->>'eligible')::boolean then coalesce(l.published_at, now()) else l.published_at end,
           publish_to_client = case when (g.gate->>'eligible')::boolean then true else l.publish_to_client end,
           status = case when (g.gate->>'eligible')::boolean and l.status in ('pending','available','pending_verification') then 'active' else l.status end
      from g
     where l.id = g.id
    returning (g.gate->>'eligible')::boolean as ok
  )
  select count(*) filter (where ok), count(*) filter (where not ok) into np, nbl from u;

  return query select nb, np, nbl;
end
$function$;

comment on function public.promote_listings() is
  'Re-judges every REVIEW_REQUIRED unit through public.listings_publish_gate() (the current twelve-argument shape, phone resolved like the trigger) and writes the verdict back. Returns (compound benchmarks refreshed, promoted, held). Callable again since 155; it had been raising "function does not exist" since 126 changed the gate shape.';
