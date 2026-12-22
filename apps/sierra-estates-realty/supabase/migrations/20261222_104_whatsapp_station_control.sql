-- ═══════════════════════════════════════════════════════════════════════════
-- 2026-12-22 — one station serves at a time
--
-- WHY
-- The WhatsApp station now has two possible homes: the AWS instance (primary)
-- and the owner's PC (fallback). Two stations holding the same WhatsApp line do
-- not fail loudly: both stay connected, both send, and every client message
-- arrives twice — which the owner cannot see and the client cannot unsee. That
-- is also how a business number gets blocked.
--
-- So "one active station" is a row, not a habit. One row says which host may
-- serve; one row per host says it is alive. A host may serve only when the row
-- names it and no other host's heartbeat is fresh or stale. Switching is a
-- recorded act that refuses while the other host is alive, and when it is done
-- by hand the record keeps who asserted the other host was stopped, and when.
--
-- READ BY
-- infra/aws/whatsapp-station/scraper/station-switch.cjs (status / claim /
-- release / heartbeat / guard / watch). The compose service `switch-guard`
-- re-reads it every 15 seconds and stops the gateway when this host may not
-- serve.
--
-- SAFETY
-- RLS is on with no policy on either table: the service role bypasses it, and
-- nobody else can read or write it. No existing table, policy or row is touched.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.station_control (
  id                    text primary key,
  active_host           text,
  updated_at            timestamptz,
  updated_by            text,
  stopped_asserted_by   text,
  stopped_asserted_at   timestamptz,
  constraint station_control_single_row check (id = 'whatsapp-station')
);

comment on table public.station_control is
  'Which host may serve the WhatsApp station. Exactly one active host; the other host must be stopped first. Read by infra/aws/whatsapp-station/scraper/station-switch.cjs.';

comment on column public.station_control.stopped_asserted_by is
  'Who asserted, by hand, that the other host was stopped. NULL when the claim was made from a cold heartbeat rather than an assertion.';

create table if not exists public.station_heartbeats (
  host     text primary key,
  seen_at  timestamptz not null default now()
);

comment on table public.station_heartbeats is
  'One row per host, refreshed while that host is running. A heartbeat past the stale window is a host that is not there; a host with no row was never instrumented, which proves nothing.';

alter table public.station_control enable row level security;
alter table public.station_heartbeats enable row level security;

insert into public.station_control (id, active_host, updated_at, updated_by)
values ('whatsapp-station', null, now(), 'migration 104')
on conflict (id) do nothing;
