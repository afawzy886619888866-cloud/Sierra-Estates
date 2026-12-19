-- ═══════════════════════════════════════════════════════════════════════════
-- 20261218_073 — LISTING CHANGE LOG + THE ONE WRITE PATH THE GRID USES
--
-- Why this exists (owner instruction 2026-12-18, Telegram anchor 170206259):
-- "عايزين نحط حاجة شبه الـsheet تبقى هي دي اللي الـagents تشتغل عليها، ومن
-- خلال الـworkflow تتعدل، ونشوف التعديل بنفسنا مع كل تغيير ومع كل حركة."
-- The sheet stops being where the work happens: the admin gets a grid over
-- public.listings that he and the agents edit, and every change is visible as
-- it happens, with who or what made it.
--
-- Three parts, and why each one is at this level:
--
--  1. listing_change_log — APPEND ONLY. One row per changed field: which unit,
--     which field, what it was, what it became, who did it, when. A correction
--     is a new row, never an update. This is the feed the grid reads.
--
--  2. log_listing_change() — a trigger on public.listings, so the record does
--     not depend on the writer being polite. The admin API, an agent, a bot, a
--     sheet sync and a hand-run SQL statement all pass through it. A writer
--     that does not identify itself is recorded as 'unknown' — never guessed
--     from context, never left out.
--
--  3. apply_listing_edit() — the single write path the grid calls. It sets the
--     actor for the transaction (so the trigger can attribute the row), then
--     updates only the whitelisted columns. Anything else is refused with
--     22023 before a single row is touched.
--
-- WHAT IS NOT LOGGED, DELIBERATELY
--   • Personal contact fields (owner_phone, owner_name, broker_phone, …) are
--     outside the tracked set: copying a phone number into a change log would
--     spread personal data into a table that is meant for edit history.
--   • updated_at alone never produces a row. A write that changes nothing is
--     not a change.
--
-- VOLUME
--   A bulk sync that rewrites N rows writes up to N × (changed fields) rows.
--   That is the honest cost of "every change is visible". Two things keep it
--   bounded: the log only records fields that actually changed, and a caller
--   doing a deliberate backfill may set `sierra.change_log_skip = 'on'` for its
--   own transaction (documented below, never set by the admin API).
--
-- REVERSIBLE WITH TWO STATEMENTS (the documented rollback):
--     drop trigger if exists listings_log_change on public.listings;
--     drop table if exists public.listing_change_log;
--   apply_listing_edit() can stay behind harmlessly; drop it too with:
--     drop function if exists public.apply_listing_edit(text, jsonb, text, text, text);
--
-- 100 % ADDITIVE. No column added to public.listings, no data rewritten, no
-- existing writer changed.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. The log ──────────────────────────────────────────────────────────────
create table if not exists public.listing_change_log (
    id           bigint generated always as identity primary key,
    listing_id   text        not null,
    listing_code text,
    field        text        not null,
    old_value    text,
    new_value    text,
    -- 'unknown' is a real answer, not a placeholder: it means the writer did
    -- not identify itself. Never filled in from a guess.
    actor        text        not null default 'unknown',
    actor_kind   text        not null default 'unknown'
                 check (actor_kind in ('human', 'agent', 'bot', 'unknown')),
    -- How the write arrived: 'admin_units_grid', 'undo', 'database', …
    source       text        not null default 'database',
    changed_at   timestamptz not null default now()
);

comment on table public.listing_change_log is
    'Append-only per-field history of public.listings. Written by the listings_log_change trigger (every writer) and read by the admin working grid. A correction is a new row.';
comment on column public.listing_change_log.actor is
    'Who made the change as they identified themselves. ''unknown'' when the writer did not identify itself — never inferred.';
comment on column public.listing_change_log.actor_kind is
    'human | agent | bot | unknown. Set by the writer for the transaction (apply_listing_edit); anything else is ''unknown''.';
comment on column public.listing_change_log.source is
    'The path the write arrived by, e.g. admin_units_grid, undo, database (a direct write).';

create index if not exists idx_listing_change_log_changed_at
    on public.listing_change_log (changed_at desc);
create index if not exists idx_listing_change_log_listing
    on public.listing_change_log (listing_id, changed_at desc);

alter table public.listing_change_log enable row level security;

drop policy if exists listing_change_log_service_write on public.listing_change_log;
create policy listing_change_log_service_write on public.listing_change_log
    for insert to service_role with check (true);

drop policy if exists listing_change_log_staff_read on public.listing_change_log;
create policy listing_change_log_staff_read on public.listing_change_log
    for select to authenticated using (true);

-- No update, no delete policy: append-only in practice as well as in intent.

-- ── 2. The trigger: every writer passes through here ────────────────────────
create or replace function public.log_listing_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    -- Tracked fields. Everything the working grid can edit, plus the fields a
    -- writer can reach around it (description, title, verification). Personal
    -- contact fields are deliberately absent.
    tracked constant text[] := array[
        'price', 'price_currency', 'area_sqm', 'bedrooms', 'bathrooms',
        'property_type', 'deal_type', 'status', 'publish_status',
        'compound', 'location_area', 'developer', 'finishing_type',
        'delivery_year', 'down_payment', 'installment_years',
        'monthly_installment', 'title', 'description',
        'verified_by', 'verified_at'
    ];
    old_row jsonb;
    new_row jsonb;
    field_name text;
    before_value text;
    after_value text;
    v_actor  text := coalesce(nullif(btrim(current_setting('sierra.change_actor', true)), ''), 'unknown');
    v_kind   text := coalesce(nullif(btrim(current_setting('sierra.change_actor_kind', true)), ''), 'unknown');
    v_source text := coalesce(nullif(btrim(current_setting('sierra.change_source', true)), ''), 'database');
begin
    -- A deliberate backfill may opt out for its own transaction only. The
    -- admin API never sets this.
    if coalesce(current_setting('sierra.change_log_skip', true), '') = 'on' then
        return null;
    end if;

    if v_kind not in ('human', 'agent', 'bot') then
        v_kind := 'unknown';
    end if;

    if tg_op = 'INSERT' then
        insert into public.listing_change_log
            (listing_id, listing_code, field, old_value, new_value, actor, actor_kind, source)
        values
            (new.id, new.code, '(created)', null, coalesce(new.code, new.id), v_actor, v_kind, v_source);
        return null;
    end if;

    old_row := to_jsonb(old);
    new_row := to_jsonb(new);

    foreach field_name in array tracked loop
        before_value := old_row ->> field_name;
        after_value  := new_row ->> field_name;
        if before_value is distinct from after_value then
            insert into public.listing_change_log
                (listing_id, listing_code, field, old_value, new_value, actor, actor_kind, source)
            values
                (new.id, new.code, field_name, before_value, after_value, v_actor, v_kind, v_source);
        end if;
    end loop;

    return null;
end;
$$;

comment on function public.log_listing_change() is
    'Append-only per-field history of public.listings (2026-12-18). Reads sierra.change_actor / _kind / _source from the transaction; an unidentified writer is recorded as unknown.';

drop trigger if exists listings_log_change on public.listings;

create trigger listings_log_change
    after insert or update on public.listings
    for each row
    execute function public.log_listing_change();

-- ── 3. The grid's one write path ────────────────────────────────────────────
create or replace function public.apply_listing_edit(
    p_id         text,
    p_patch      jsonb,
    p_actor      text default 'unknown',
    p_actor_kind text default 'unknown',
    p_source     text default 'admin_units_grid'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    -- The writable set. Mirrors EDITABLE_FIELDS in
    -- apps/sierra-estates-realty/lib/server/units-grid/fields.ts — change both
    -- together, or the grid will offer a field the database refuses.
    allowed constant text[] := array[
        'price', 'area_sqm', 'bedrooms', 'bathrooms', 'property_type',
        'deal_type', 'status', 'publish_status', 'price_currency'
    ];
    field_name text;
    assignments text[] := array[]::text[];
    updated_row jsonb;
begin
    if p_id is null or btrim(p_id) = '' then
        raise exception 'apply_listing_edit: a listing id is required'
            using errcode = '22023';
    end if;

    if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
        raise exception 'apply_listing_edit: the patch must be a non-empty object'
            using errcode = '22023';
    end if;

    for field_name in select jsonb_object_keys(p_patch) loop
        if not (field_name = any(allowed)) then
            raise exception 'apply_listing_edit: % is not an editable field', field_name
                using errcode = '22023',
                      hint = 'The working grid writes a fixed, small set of columns. Extend both this function and lib/server/units-grid/fields.ts to add one.';
        end if;
        assignments := assignments || (
            case field_name
                when 'price'          then format('price = %L::numeric',          p_patch ->> field_name)
                when 'area_sqm'       then format('area_sqm = %L::numeric',       p_patch ->> field_name)
                when 'bedrooms'       then format('bedrooms = %L::int',           p_patch ->> field_name)
                when 'bathrooms'      then format('bathrooms = %L::int',          p_patch ->> field_name)
                else format('%I = %L', field_name, p_patch ->> field_name)
            end
        );
    end loop;

    -- Attribute the write for this transaction so log_listing_change() can
    -- record who did it. Transaction-local (true), so it never leaks to the
    -- next caller on a pooled connection.
    perform set_config('sierra.change_actor', coalesce(nullif(btrim(p_actor), ''), 'unknown'), true);
    perform set_config('sierra.change_actor_kind',
        case when p_actor_kind in ('human', 'agent', 'bot') then p_actor_kind else 'unknown' end, true);
    perform set_config('sierra.change_source', coalesce(nullif(btrim(p_source), ''), 'admin_units_grid'), true);

    execute format(
        'update public.listings set %s, updated_at = now() where id = $1 returning to_jsonb(listings.*)',
        array_to_string(assignments, ', ')
    ) into updated_row using p_id;

    if updated_row is null then
        raise exception 'apply_listing_edit: no listing with id %', p_id
            using errcode = 'P0002';
    end if;

    return updated_row;
end;
$$;

comment on function public.apply_listing_edit(text, jsonb, text, text, text) is
    'The admin working grid''s single write path (2026-12-18): whitelisted columns only, actor recorded for the change log, price gate still enforced by listings_publish_price_sanity.';

revoke all on function public.apply_listing_edit(text, jsonb, text, text, text) from public;
revoke all on function public.apply_listing_edit(text, jsonb, text, text, text) from anon;
revoke all on function public.apply_listing_edit(text, jsonb, text, text, text) from authenticated;
grant execute on function public.apply_listing_edit(text, jsonb, text, text, text) to service_role;
