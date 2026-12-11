-- Local bridge: the owner's PC posts one heartbeat row per host every 60s.
-- The Cloudflare admin surface reads only this table; it never calls the PC.
--
-- Written by  POST /api/local/heartbeat   (shared key, service role)
-- Read by     GET  /api/admin/system-state (staff session)
--
-- Deliberately no RLS policies for anon/authenticated: service role only.

create table if not exists public.local_heartbeat (
  id                  text primary key,
  host                text,
  runner_up           boolean not null default false,
  runner_detail       text,
  wa_lines_active     integer not null default 0,
  wa_lines_total      integer not null default 0,
  wa_total_sent       integer not null default 0,
  harvester_units     integer not null default 0,
  harvester_broken    integer not null default 0,
  harvester_last_at   timestamptz,
  n8n_reachable       boolean not null default false,
  n8n_last_run_at     timestamptz,
  tunnel_url          text,
  last_sheet_sync_at  timestamptz,
  notes               jsonb not null default '{}'::jsonb,
  updated_at          timestamptz not null default now()
);

create index if not exists local_heartbeat_updated_idx
  on public.local_heartbeat (updated_at desc);

alter table public.local_heartbeat enable row level security;

comment on table public.local_heartbeat is
  'One row per owner PC, posted by scripts/local/heartbeat.mjs every 60s. Read by /api/admin/system-state.';
