-- 20261220_077_admin_keys_vault.sql
-- The Keys screen: one protected place for every API key and credential.
--
-- Owner request 2026-12-20 (Telegram anchor 196742030): "البرين يبقى فيه كل
-- الاسرار والاي بي ايز... حاجة تبقى محمية بباسورد". He hunts for keys across
-- documents, chats and services today; the console should hold them once.
--
-- Design, in the order the guarantees matter:
--
--  1. THE VALUE NEVER SITS IN A COLUMN WE CAN SELECT.
--     Each stored value is a Supabase Vault secret (vault.secrets, encrypted
--     with pgsodium's root key, which is not reachable from SQL or the API).
--     public.admin_secrets holds only METADATA plus the vault secret's id.
--     Reading a value means calling admin_secret_reveal(), which decrypts and
--     writes an audit row in the same transaction.
--
--  2. THE SCREEN IS SUPERADMIN-ONLY AT THE DATABASE LEVEL.
--     RLS on both tables, forced, with a single SELECT policy built on the
--     existing public.is_superadmin() helper (the same helper the four access
--     levels use). No INSERT/UPDATE/DELETE policy exists at all, so the tables
--     are read-only to every API caller; writes happen only through the
--     SECURITY DEFINER functions below, which re-check the actor's role
--     themselves. admin/staff/partner JWTs get zero rows, not a filtered view.
--
--  3. A REVEAL IS ALWAYS AUDITED.
--     admin_secret_audit is written inside the reveal function, so there is no
--     code path that returns a value without a row saying who took it, when and
--     which key.
--
--  4. KEYS WE CANNOT READ BACK ARE NOT INVENTED.
--     status = 'known_to_exist' marks a key whose existence is established
--     (GitHub Actions secret, a file on the owner's PC, a provider dashboard)
--     but whose value this system never held. The screen lists it with no copy
--     button instead of pretending.

-- ── metadata ────────────────────────────────────────────────────────────────
create table if not exists public.admin_secrets (
  key_name        text primary key,
  service         text not null,
  purpose         text not null,
  used_by         text[] not null default '{}',
  environment     text not null default 'production',
  status          text not null default 'stored',
  vault_secret_id uuid,
  last_rotated_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint admin_secrets_status_check
    check (status in ('stored', 'known_to_exist', 'revoked')),
  -- A row that claims to hold a value must point at one. This is the constraint
  -- that stops a "stored" row from silently becoming an empty promise.
  constraint admin_secrets_stored_needs_secret
    check (status <> 'stored' or vault_secret_id is not null),
  constraint admin_secrets_key_name_check
    check (key_name ~ '^[a-z0-9_]{3,64}$')
);

comment on table public.admin_secrets is
  'Metadata for the Keys screen. Values live in Supabase Vault; this table only points at them.';

create index if not exists admin_secrets_service_idx on public.admin_secrets (service);

-- ── audit ───────────────────────────────────────────────────────────────────
create table if not exists public.admin_secret_audit (
  id          bigserial primary key,
  key_name    text not null,
  actor_uid   uuid,
  actor_email text,
  action      text not null,
  ip          text,
  created_at  timestamptz not null default now(),
  constraint admin_secret_audit_action_check
    check (action in ('reveal', 'store', 'register', 'revoke', 'denied'))
);

create index if not exists admin_secret_audit_key_idx
  on public.admin_secret_audit (key_name, created_at desc);
create index if not exists admin_secret_audit_created_idx
  on public.admin_secret_audit (created_at desc);

comment on table public.admin_secret_audit is
  'One row per reveal/store of a key. Written only by the SECURITY DEFINER functions.';

-- ── who counts as the owner ────────────────────────────────────────
-- The console has always treated one address as the owner (OWNER_CEO_EMAIL in
-- lib/inventory-agent-access.ts). Its profiles row is 'admin', not 'superadmin',
-- so a policy that only asked is_superadmin() would lock the owner out of his
-- own key drawer. This helper states the same rule in the database, without
-- touching any other table's policies.
create or replace function public.is_owner_account()
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = (select auth.uid())
       and lower(p.email) = 'a.fawzy8866@gmail.com'
       and coalesce(lower(p.status), 'active') not in ('suspended', 'deleted', 'pending')
  )
$$;

-- ── RLS: superadmin reads, nobody writes through the API ────────────────────
alter table public.admin_secrets enable row level security;
alter table public.admin_secrets force row level security;
alter table public.admin_secret_audit enable row level security;
alter table public.admin_secret_audit force row level security;

drop policy if exists admin_secrets_superadmin_read on public.admin_secrets;
create policy admin_secrets_superadmin_read on public.admin_secrets
  for select to authenticated
  using (public.is_superadmin() or public.is_owner_account());

drop policy if exists admin_secret_audit_superadmin_read on public.admin_secret_audit;
create policy admin_secret_audit_superadmin_read on public.admin_secret_audit
  for select to authenticated
  using (public.is_superadmin() or public.is_owner_account());

revoke all on table public.admin_secrets from anon, authenticated;
grant select on table public.admin_secrets to authenticated;
revoke all on table public.admin_secret_audit from anon, authenticated;
grant select on table public.admin_secret_audit to authenticated;

-- ── reveal ──────────────────────────────────────────────────────────────────
create or replace function public.admin_secret_reveal(
  p_key_name text,
  p_actor_email text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'vault', 'pg_temp'
as $$
declare
  v_actor public.profiles%rowtype;
  v_row   public.admin_secrets%rowtype;
  v_value text;
begin
  -- Who is asking: a real superadmin profile, active, matched by email so the
  -- check does not depend on which auth path minted the caller's session.
  select * into v_actor
    from public.profiles
   where lower(email) = lower(btrim(p_actor_email))
     and (lower(role) = 'superadmin' or lower(email) = 'a.fawzy8866@gmail.com')
     and coalesce(lower(status), 'active') not in ('suspended', 'deleted', 'pending')
   limit 1;

  if v_actor.id is null then
    raise exception 'admin_secret_reveal: caller is not an active superadmin'
      using errcode = '42501';
  end if;

  select * into v_row from public.admin_secrets where key_name = p_key_name;

  if v_row.key_name is null then
    raise exception 'admin_secret_reveal: unknown key %', p_key_name using errcode = 'P0002';
  end if;
  if v_row.status <> 'stored' or v_row.vault_secret_id is null then
    raise exception 'admin_secret_reveal: % has no stored value (status %)', p_key_name, v_row.status
      using errcode = 'P0002';
  end if;

  select decrypted_secret into v_value
    from vault.decrypted_secrets
   where id = v_row.vault_secret_id;

  if v_value is null then
    raise exception 'admin_secret_reveal: vault secret for % is unreadable', p_key_name
      using errcode = 'P0002';
  end if;

  insert into public.admin_secret_audit (key_name, actor_uid, actor_email, action)
  values (p_key_name, v_actor.id, v_actor.email, 'reveal');

  return jsonb_build_object(
    'key_name', v_row.key_name,
    'service', v_row.service,
    'value', v_value,
    'last_rotated_at', v_row.last_rotated_at
  );
end;
$$;

revoke all on function public.admin_secret_reveal(text, text) from public, anon, authenticated;
grant execute on function public.admin_secret_reveal(text, text) to service_role;

-- ── register / store / rotate ───────────────────────────────────────────────
-- One entry point for the three writes the screen needs:
--   p_value not null            → store (create or rotate the vault secret)
--   p_value null, status stored → rejected (see the table constraint)
--   status known_to_exist       → register a key we know about but cannot read
create or replace function public.admin_secret_register(
  p_key_name text,
  p_service text,
  p_purpose text,
  p_used_by text[],
  p_environment text,
  p_status text,
  p_value text,
  p_actor_email text,
  p_last_rotated_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'vault', 'pg_temp'
as $$
declare
  v_actor  public.profiles%rowtype;
  v_row    public.admin_secrets%rowtype;
  v_secret uuid;
  v_status text := coalesce(nullif(btrim(p_status), ''), 'stored');
begin
  select * into v_actor
    from public.profiles
   where lower(email) = lower(btrim(p_actor_email))
     and (lower(role) = 'superadmin' or lower(email) = 'a.fawzy8866@gmail.com')
     and coalesce(lower(status), 'active') not in ('suspended', 'deleted', 'pending')
   limit 1;

  if v_actor.id is null then
    raise exception 'admin_secret_register: caller is not an active superadmin'
      using errcode = '42501';
  end if;

  if v_status not in ('stored', 'known_to_exist', 'revoked') then
    raise exception 'admin_secret_register: bad status %', v_status using errcode = '22023';
  end if;
  if v_status = 'stored' and (p_value is null or length(p_value) = 0) then
    raise exception 'admin_secret_register: % cannot be stored with an empty value', p_key_name
      using errcode = '22023';
  end if;

  select * into v_row from public.admin_secrets where key_name = p_key_name;

  if v_status = 'stored' then
    if v_row.vault_secret_id is not null then
      perform vault.update_secret(
        v_row.vault_secret_id,
        p_value,
        'admin_keys:' || p_key_name,
        left(p_purpose, 400),
        null
      );
      v_secret := v_row.vault_secret_id;
    else
      v_secret := vault.create_secret(
        p_value,
        'admin_keys:' || p_key_name,
        left(p_purpose, 400),
        null
      );
    end if;
  else
    v_secret := v_row.vault_secret_id; -- keep whatever was there (usually null)
  end if;

  insert into public.admin_secrets as s (
    key_name, service, purpose, used_by, environment, status, vault_secret_id, last_rotated_at
  ) values (
    p_key_name,
    p_service,
    p_purpose,
    coalesce(p_used_by, '{}'),
    coalesce(nullif(btrim(p_environment), ''), 'production'),
    v_status,
    v_secret,
    case when v_status = 'stored' then coalesce(p_last_rotated_at, now()) else v_row.last_rotated_at end
  )
  on conflict (key_name) do update set
    service         = excluded.service,
    purpose         = excluded.purpose,
    used_by         = excluded.used_by,
    environment     = excluded.environment,
    status          = excluded.status,
    vault_secret_id = excluded.vault_secret_id,
    last_rotated_at = excluded.last_rotated_at,
    updated_at      = now();

  insert into public.admin_secret_audit (key_name, actor_uid, actor_email, action)
  values (
    p_key_name,
    v_actor.id,
    v_actor.email,
    case when v_status = 'stored' then 'store' else 'register' end
  );

  return jsonb_build_object(
    'key_name', p_key_name,
    'status', v_status,
    'has_value', v_secret is not null
  );
end;
$$;

revoke all on function public.admin_secret_register(text, text, text, text[], text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_secret_register(text, text, text, text[], text, text, text, text, timestamptz)
  to service_role;
