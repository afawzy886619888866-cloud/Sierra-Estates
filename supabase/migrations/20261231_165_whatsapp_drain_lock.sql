-- Migration 165: one WhatsApp drain at a time, enforced in the database.
--
-- WHY THIS EXISTS (2026-12-31). The station is moving to AWS with his PC kept as
-- a backup, and a backup that can still drain is not a backup. Two drainers
-- reading public.whatsapp_queue send the same message to the same real owner
-- twice, and that cannot be taken back. A per-row claim does not cover it: two
-- passes that each claim different rows still double the throughput and the
-- contact rate, and the queue's own approval/quota guards were never a mutual
-- exclusion between hosts.
--
-- So the exclusion is one row, and it is a lease:
--   * a drainer must hold the row to touch the queue at all;
--   * a second drainer is REFUSED, not merely unlikely to overlap — the
--     acquire call returns no token while a live lease exists;
--   * a lease has an end, so a drainer that dies does not stop the queue for
--     longer than its TTL;
--   * the holder is named, so "which station is draining" is answerable from
--     the database rather than from someone's memory.
--
-- Idempotent and additive: one new table, three functions, no change to any
-- existing table or row. Applied by .github/workflows/deploy-supabase.yml.

create table if not exists public.whatsapp_drain_lock (
  -- A boolean primary key with a check makes the table exactly one row: there is
  -- no way to insert a second lock, so there is no way to have two drains.
  id            boolean primary key default true check (id),
  holder        text        not null,
  token         uuid        not null,
  acquired_at   timestamptz not null default now(),
  heartbeat_at  timestamptz not null default now(),
  expires_at    timestamptz not null,
  -- Free-form, for the record: host, instance id, station role.
  details       jsonb       not null default '{}'::jsonb
);

comment on table public.whatsapp_drain_lock is
  'The single WhatsApp queue drain lease. Exactly one row, so exactly one drainer. A second drainer is refused while a live lease exists; an expired lease can be taken over.';

alter table public.whatsapp_drain_lock enable row level security;
revoke all on public.whatsapp_drain_lock from anon;
revoke all on public.whatsapp_drain_lock from authenticated;
grant all on public.whatsapp_drain_lock to service_role;

drop policy if exists whatsapp_drain_lock_service_all on public.whatsapp_drain_lock;
create policy whatsapp_drain_lock_service_all
  on public.whatsapp_drain_lock
  for all
  to service_role
  using (true)
  with check (true);

/**
 * Take the drain lease, or be told who holds it.
 *
 * Atomic in one statement: the INSERT creates the row when it does not exist,
 * and the ON CONFLICT ... WHERE only updates it when the existing lease has
 * expired. Two callers racing produce one winner and one refusal, because the
 * second one's WHERE no longer matches.
 *
 * Returns jsonb:
 *   { acquired: true,  token, holder, expires_at }
 *   { acquired: false, holder, expires_at }        -- someone else is draining
 */
create or replace function public.whatsapp_drain_lock_acquire(
  p_holder      text,
  p_ttl_seconds integer default 180,
  p_details     jsonb   default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_holder  text := nullif(btrim(coalesce(p_holder, '')), '');
  v_ttl     integer := greatest(30, least(coalesce(p_ttl_seconds, 180), 3600));
  v_token   uuid := gen_random_uuid();
  v_row     public.whatsapp_drain_lock;
begin
  if v_holder is null then
    raise exception 'whatsapp_drain_lock_acquire: a holder name is required';
  end if;

  insert into public.whatsapp_drain_lock as l (id, holder, token, acquired_at, heartbeat_at, expires_at, details)
  values (true, v_holder, v_token, now(), now(), now() + make_interval(secs => v_ttl), coalesce(p_details, '{}'::jsonb))
  on conflict (id) do update
     set holder       = excluded.holder,
         token        = excluded.token,
         acquired_at  = excluded.acquired_at,
         heartbeat_at = excluded.heartbeat_at,
         expires_at   = excluded.expires_at,
         details      = excluded.details
   where l.expires_at < now()
  returning * into v_row;

  if v_row.token is not null and v_row.token = v_token then
    return jsonb_build_object(
      'acquired', true,
      'token', v_row.token,
      'holder', v_row.holder,
      'expires_at', v_row.expires_at
    );
  end if;

  select * into v_row from public.whatsapp_drain_lock where id = true;
  return jsonb_build_object(
    'acquired', false,
    'holder', v_row.holder,
    'expires_at', v_row.expires_at
  );
end;
$$;

/** Extend a lease the caller still holds. False when the token is no longer the holder's. */
create or replace function public.whatsapp_drain_lock_heartbeat(
  p_token       uuid,
  p_ttl_seconds integer default 180
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ttl   integer := greatest(30, least(coalesce(p_ttl_seconds, 180), 3600));
  v_count integer;
begin
  update public.whatsapp_drain_lock
     set heartbeat_at = now(),
         expires_at   = now() + make_interval(secs => v_ttl)
   where id = true and token = p_token;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

/** Give the lease back. Only the holder can, and a stale token is a no-op. */
create or replace function public.whatsapp_drain_lock_release(p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.whatsapp_drain_lock
     set expires_at = now()
   where id = true and token = p_token;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

/** Who is draining, and is the lease live. Reads no queue data. */
create or replace function public.whatsapp_drain_lock_state()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object(
              'holder', holder,
              'acquired_at', acquired_at,
              'heartbeat_at', heartbeat_at,
              'expires_at', expires_at,
              'live', expires_at > now(),
              'details', details
            )
       from public.whatsapp_drain_lock
      where id = true),
    jsonb_build_object('holder', null, 'live', false)
  );
$$;

revoke all on function public.whatsapp_drain_lock_acquire(text, integer, jsonb) from anon, authenticated;
revoke all on function public.whatsapp_drain_lock_heartbeat(uuid, integer) from anon, authenticated;
revoke all on function public.whatsapp_drain_lock_release(uuid) from anon, authenticated;
revoke all on function public.whatsapp_drain_lock_state() from anon, authenticated;
grant execute on function public.whatsapp_drain_lock_acquire(text, integer, jsonb) to service_role;
grant execute on function public.whatsapp_drain_lock_heartbeat(uuid, integer) to service_role;
grant execute on function public.whatsapp_drain_lock_release(uuid) to service_role;
grant execute on function public.whatsapp_drain_lock_state() to service_role;
