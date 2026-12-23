-- 2026-12-23. The Sunday list's ranking, in one place.
--
-- The route used to rank by unit_scores alone, which scores 368 units a night;
-- only 33 of those are both contactable and sanely priced, so it could never
-- fill 50 rows and it returned ok:true with 33. It also read contacts from the
-- owner_phone/broker_phone columns, which miss the phones the publish gate can
-- see, and it preferred the owner over the broker.
--
-- This function is the rule, stated once:
--
--   pool     active/available, PUBLISHABLE, price > 0, area > 0, a compound
--            with at least 10 comparable units of the same deal type
--   contact  a usable Egyptian mobile: the broker's number first, then the
--            owner's, then the same two through listing_contact_phone()
--   value    rent against the compound's median monthly rent, sale/resale
--            against the compound's median price per m2
--   band     0.80x to 1.00x of that median, so a rent recorded as 5 EGP or a
--            sale at 3% of the median cannot enter
--   rank     lowest ratio first, one unit per phone number, up to 25 sale and
--            25 rent, topped up from the other side to p_limit
--
-- It is read-only and safe to call from anywhere.

create or replace function public.sunday_list_candidates(p_limit integer default 50)
returns table (
  rn integer,
  code text,
  compound text,
  deal_type text,
  price numeric,
  area_sqm numeric,
  bedrooms integer,
  finishing_type text,
  contact_name text,
  phone text,
  contact_kind text,
  ratio numeric,
  comp_n bigint,
  bench numeric,
  created_at timestamptz,
  engine_score numeric
)
language sql
stable
-- The ranking reads the whole offerable inventory twice (pool and benchmark).
-- PostgREST runs a statement timeout far shorter than that on a cold start, so
-- the function sets its own: it is a read, and 45s is still well inside the
-- route's maxDuration of 60.
set statement_timeout = '45s'
as $fn$
with l0 as (
  select l.id, l.code, l.compound, l.deal_type, l.price, l.area_sqm, l.bedrooms, l.finishing_type,
         l.owner_name, l.broker_name, l.created_at,
         public.listing_contact_phone(l.code, l.owner_phone, l.broker_phone, l.owner_id::text, l.owner_name, l.raw_data) resolved,
         regexp_replace(coalesce(l.broker_phone,''),'[^0-9]','','g') bd,
         regexp_replace(coalesce(l.owner_phone,''),'[^0-9]','','g') od,
         regexp_replace(coalesce(public.listing_contact_phone(l.code, l.owner_phone, l.broker_phone, l.owner_id::text, l.owner_name, l.raw_data),''),'[^0-9]','','g') rd
  from public.listings l
  where l.status in ('active','available') and l.publish_status = 'PUBLISHABLE'
    and coalesce(l.price,0) > 0 and coalesce(l.area_sqm,0) > 0
    and coalesce(btrim(l.compound),'') <> ''
),
l1 as (
  select l0.*,
    case when bd ~ '^20[0-9]{10}$' then '0'||substr(bd,3) when bd ~ '^1[0-2][0-9]{8}$' then '0'||bd else bd end bph,
    case when od ~ '^20[0-9]{10}$' then '0'||substr(od,3) when od ~ '^1[0-2][0-9]{8}$' then '0'||od else od end oph,
    case when rd ~ '^20[0-9]{10}$' then '0'||substr(rd,3) when rd ~ '^1[0-2][0-9]{8}$' then '0'||rd else rd end rph
  from l0
),
bench as (
  select lower(btrim(compound)) c, (deal_type = 'rent') is_rent,
         case when deal_type = 'rent' then percentile_cont(0.5) within group (order by price)
              else percentile_cont(0.5) within group (order by price/area_sqm) end med,
         count(*) n
  from public.listings
  where status in ('active','available') and coalesce(price,0) > 0 and coalesce(area_sqm,0) > 0
    and coalesce(btrim(compound),'') <> ''
  group by 1,2 having count(*) >= 10
),
cand as (
  select l1.*, b.med, b.n comp_n,
    case when l1.deal_type = 'rent' then l1.price / b.med
         else (l1.price/l1.area_sqm) / b.med end ratio
  from l1 join bench b on lower(btrim(l1.compound)) = b.c and (l1.deal_type = 'rent') = b.is_rent
),
pick as (
  select cand.*,
    case when bph ~ '^01[0-2][0-9]{8}$' and bph <> all(array['01020030040','01223456789','01112345678','01001234567','01555515501']) then bph
         when oph ~ '^01[0-2][0-9]{8}$' and oph <> all(array['01020030040','01223456789','01112345678','01001234567','01555515501']) then oph
         when rph ~ '^01[0-2][0-9]{8}$' and rph <> all(array['01020030040','01223456789','01112345678','01001234567','01555515501']) then rph end phone,
    case when bph ~ '^01[0-2][0-9]{8}$' and bph <> all(array['01020030040','01223456789','01112345678','01001234567','01555515501']) then 'broker'
         when oph ~ '^01[0-2][0-9]{8}$' and oph <> all(array['01020030040','01223456789','01112345678','01001234567','01555515501']) then 'owner'
         else 'owner' end kind,
    case when bph ~ '^01[0-2][0-9]{8}$' and bph <> all(array['01020030040','01223456789','01112345678','01001234567','01555515501']) then broker_name
         when oph ~ '^01[0-2][0-9]{8}$' and oph <> all(array['01020030040','01223456789','01112345678','01001234567','01555515501']) then owner_name
         else owner_name end cname
  from cand
  where ratio between 0.80 and 1.00
    and coalesce(bedrooms,0) > 0
    and comp_n >= 10
    and ((deal_type = 'rent' and price between 2000 and 400000) or (deal_type <> 'rent' and price >= 500000))
),
dedup as (
  select distinct on (phone) * from pick where phone is not null
  order by phone, ratio asc, created_at desc nulls last
),
ranked as (
  select d.*, row_number() over (partition by (d.deal_type = 'rent') order by d.ratio asc, d.created_at desc nulls last, d.code) side_rn
  from dedup d
),
first_pass as (
  select * from ranked where side_rn <= 25
),
fill as (
  select r.* from ranked r
  where r.side_rn > 25
    and r.phone not in (select phone from first_pass)
  order by r.ratio asc, r.created_at desc nulls last, r.code
  limit greatest(0, p_limit - (select count(*) from first_pass))
),
final as (
  select * from first_pass
  union all
  select * from fill
)
select row_number() over (order by (f.deal_type = 'rent'), f.ratio asc, f.created_at desc nulls last, f.code)::int as rn,
       f.code, f.compound, f.deal_type, f.price, f.area_sqm, f.bedrooms, f.finishing_type,
       f.cname as contact_name, f.phone, f.kind as contact_kind, round(f.ratio::numeric, 3) as ratio,
       f.comp_n, round(f.med::numeric, 0) as bench, f.created_at, s.score as engine_score
from final f
left join public.unit_scores s on s.listing_id = f.id
order by 1
limit p_limit;
$fn$;

comment on function public.sunday_list_candidates(integer) is
  'The Sunday broker list: the best units by value against their own compound, one per contact. Read-only.';
