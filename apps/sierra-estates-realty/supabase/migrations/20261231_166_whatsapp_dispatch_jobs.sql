-- 166 — durable preview/confirm jobs for the admin WhatsApp dispatcher.
--
-- The dispatcher keeps jobs in memory per process (lib/whatsapp/dispatch/job-store.ts).
-- This table is the durable seam: a preview survives a restart, and the confirm
-- step can prove it is acting on the exact job the admin read.
--
-- Guardrails encoded here, not in prose:
--   * line is constrained away from line-2 (Leila's inbound sales line).
--   * a job can only move previewed -> running -> completed/stopped/expired.
--   * outcomes are append-only and carry jobId, unitCode, phone, status, at.
-- No owner contact is stored: messages are already sanitized before they land here.

create table if not exists public.whatsapp_dispatch_jobs (
  job_id text primary key,
  kind text not null check (kind in ('single_unit', 'campaign')),
  line text not null,
  status text not null default 'previewed'
    check (status in ('previewed', 'running', 'stopped', 'completed', 'expired')),
  messages jsonb not null default '[]'::jsonb,
  skipped jsonb not null default '[]'::jsonb,
  requested_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  confirmed_at timestamptz,
  constraint whatsapp_dispatch_jobs_line_not_line2
    check (lower(replace(line, '_', '-')) not in ('line-2', 'line2', '2')),
  constraint whatsapp_dispatch_jobs_expiry_after_creation
    check (expires_at > created_at)
);

create table if not exists public.whatsapp_dispatch_outcomes (
  id bigserial primary key,
  job_id text not null references public.whatsapp_dispatch_jobs (job_id) on delete cascade,
  unit_code text not null,
  phone text not null,
  status text not null check (status in ('sent', 'failed', 'skipped')),
  error text,
  message_id text,
  at timestamptz not null default now()
);

create index if not exists whatsapp_dispatch_outcomes_job_idx
  on public.whatsapp_dispatch_outcomes (job_id, at desc);
create index if not exists whatsapp_dispatch_outcomes_phone_day_idx
  on public.whatsapp_dispatch_outcomes (phone, unit_code, at desc);
create index if not exists whatsapp_dispatch_jobs_expiry_idx
  on public.whatsapp_dispatch_jobs (expires_at);

alter table public.whatsapp_dispatch_jobs enable row level security;
alter table public.whatsapp_dispatch_outcomes enable row level security;

-- Service-role only: the dispatcher runs on the server and admins read it through
-- the API route, never from the browser.
drop policy if exists whatsapp_dispatch_jobs_service_role on public.whatsapp_dispatch_jobs;
create policy whatsapp_dispatch_jobs_service_role on public.whatsapp_dispatch_jobs
  for all using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

drop policy if exists whatsapp_dispatch_outcomes_service_role on public.whatsapp_dispatch_outcomes;
create policy whatsapp_dispatch_outcomes_service_role on public.whatsapp_dispatch_outcomes
  for all using (auth.role() = 'service_role') with check (auth.role() = 'service_role');
