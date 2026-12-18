-- ═══════════════════════════════════════════════════════════════════════════
-- 20261218_071 — PUBLISH GATE: PRICE-SANITY CEILING IN THE DATABASE
--
-- Why this exists (2026-12-18). Two Al Rehab resales reached the public grid
-- with impossible prices: REH-S-2120 at 650,000,000 EGP for 127 sqm (5,118,110
-- EGP/sqm) and REH-S-2227 at 870,300,170 EGP for 103 sqm (8,449,516 EGP/sqm),
-- against a measured market median of 54,622 EGP/sqm. They were quarantined to
-- REVIEW_REQUIRED at 07:22Z, and something set both back to PUBLISHABLE at
-- 08:19Z, one second apart, leaving no status_history entry and no
-- automation_runs row: a publish that no audit path records.
--
-- The application-level gate (workflows/lib/price-sanity.js, PR #349) only
-- covers the sheets import: it holds a NEW row and demotes a live row whose
-- price changed during that sync. It cannot see an admin publish, an Apps
-- Script push, or any other writer. This trigger is the same rule enforced at
-- the one place every writer must pass through.
--
-- THE RULE, deliberately narrow (it mirrors the code, not a new policy):
--   • Fires when a row BECOMES publishable, or when a row that is already
--     publishable changes its price, area or currency. A metadata-only update
--     to an existing live row is never blocked, so ordinary edits and the
--     sheets sync keep working even on a row that is already live and wrong.
--   • Judges only rows it can judge: price > 0, area_sqm > 0, and currency
--     explicitly EGP. No area, no currency, or a non-EGP price means NO
--     decision — a missing area is a different defect and must not be turned
--     into a publish block here.
--   • Ceiling 500,000 EGP/sqm, the same constant as
--     workflows/lib/price-sanity.js (≈9x the 54,622 median). Change both
--     together.
--   • HUMAN ESCAPE HATCH: a row carrying provenance (verified_at or
--     verified_by) may be published at any price. Verification is the one
--     thing that outranks this gate, exactly as it outranks every other
--     automated rule in this schema.
--
-- REVERSIBLE WITH ONE STATEMENT (this is the documented rollback):
--     drop trigger if exists listings_publish_price_sanity on public.listings;
-- The function can stay behind harmlessly; drop it too if you want it gone:
--     drop function if exists public.guard_publish_price_sanity();
--
-- 100 % ADDITIVE. No column, no data change, no backfill. Existing PUBLISHABLE
-- rows are not touched: the trigger only sees rows that are written after it
-- exists, so the 172 rows currently live above the ceiling stay live until
-- they are individually fixed or quarantined — that is the separate decision
-- already with the owner.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.guard_publish_price_sanity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    -- Keep in step with workflows/lib/price-sanity.js (MAX_PRICE_PER_SQM_EGP).
    ceiling constant numeric := 500000;
    ppm     numeric;
begin
    -- Only rows that are (or are becoming) public matter here.
    if new.publish_status is distinct from 'PUBLISHABLE' then
        return new;
    end if;

    -- A metadata-only update to an already-live row is never blocked: the
    -- sheets sync and ordinary admin edits must keep working, including on a
    -- row that is already live with a bad price (quarantining that row is a
    -- separate, deliberate action).
    if tg_op = 'UPDATE'
       and old.publish_status = 'PUBLISHABLE'
       and new.price is not distinct from old.price
       and new.area_sqm is not distinct from old.area_sqm
       and new.price_currency is not distinct from old.price_currency then
        return new;
    end if;

    -- Human verification outranks the gate.
    if new.verified_at is not null
       or (new.verified_by is not null and btrim(new.verified_by) <> '') then
        return new;
    end if;

    -- Judge only what can be judged.
    if coalesce(new.price, 0) <= 0
       or coalesce(new.area_sqm, 0) <= 0
       or upper(coalesce(new.price_currency, '')) <> 'EGP' then
        return new;
    end if;

    ppm := new.price / new.area_sqm;
    if ppm > ceiling then
        raise exception
            'publish blocked by price-sanity gate: unit % is % EGP for % sqm = % EGP/sqm, above the % EGP/sqm ceiling. Fix the price, or set verified_by/verified_at to publish it deliberately.',
            coalesce(new.code, new.id::text, '(no code)'),
            round(new.price), new.area_sqm, round(ppm), ceiling
            using errcode = 'check_violation',
                  hint = 'The two Al Rehab rows that reached the public grid on 2026-12-18 were blocked here. Reversible: drop trigger listings_publish_price_sanity on public.listings.';
    end if;

    return new;
end;
$$;

comment on function public.guard_publish_price_sanity() is
    'Publish gate (2026-12-18): refuses a transition to PUBLISHABLE when price/sqm exceeds 500,000 EGP, unless the row carries human verification. Mirrors workflows/lib/price-sanity.js.';

drop trigger if exists listings_publish_price_sanity on public.listings;

create trigger listings_publish_price_sanity
    before insert or update of publish_status, price, area_sqm, price_currency
    on public.listings
    for each row
    execute function public.guard_publish_price_sanity();
