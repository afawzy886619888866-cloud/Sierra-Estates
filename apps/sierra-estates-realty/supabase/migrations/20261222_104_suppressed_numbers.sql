-- 20261222_104_suppressed_numbers.sql
--
-- A number we must never message again, wherever the queue got it from.
--
-- 2026-12-22: the business line 01092048333 died and was replaced by 01133892192.
-- The site and the sheet were cleaned, but nothing stopped a message to the old
-- number that was already sitting in whatsapp_queue: the dispatcher reads the
-- destination from whatsapp_queue.recipient_phone, not from any screen. A
-- soft delete on an admin view would have hidden the row and sent the message.
--
-- This table is the one place a number can be marked unsendable. It is read by
-- workflows/10-whatsapp-dispatch/dispatch.js before every send, and by the
-- enqueue path before a row is written.
--
-- Keyed by normalized digits: country code + number, digits only
-- (normalizePhoneCanonical in workflows/lib/opt-out-guard.js produces this shape).

create table if not exists public.suppressed_numbers (
  digits      text primary key check (digits ~ '^[0-9]{9,15}$'),
  reason      text not null,
  source      text not null,
  created_at  timestamptz not null default now()
);

comment on table public.suppressed_numbers is
  'Numbers that must never be messaged. Keyed by normalized digits (20 + local number). Read by the WhatsApp dispatcher before every send, and by the enqueue path before a row is queued. A row here is not a display filter: it stops the message.';
comment on column public.suppressed_numbers.reason is
  'Why: dead line, opted out, complaint, wrong number. Written for the next person, not for a machine.';
comment on column public.suppressed_numbers.source is
  'Where it came from: manual, whatsapp_queue, opt_out, listings.';

alter table public.suppressed_numbers enable row level security;

-- Read-only for signed-in clients; writes go through the service role, which
-- bypasses RLS. No insert/update/delete policy is granted on purpose.
drop policy if exists suppressed_numbers_read on public.suppressed_numbers;
create policy suppressed_numbers_read on public.suppressed_numbers
  for select to authenticated using (true);

-- whatsapp_queue needs a terminal status that says what happened. A suppressed
-- row that is silently dropped is indistinguishable from a bug; this one is
-- visible in the queue and in any count of it.
alter table public.whatsapp_queue drop constraint if exists whatsapp_queue_status_check;
alter table public.whatsapp_queue add constraint whatsapp_queue_status_check
  check (status in ('pending', 'queued', 'processing', 'sending', 'sent',
                    'delivered', 'read', 'failed', 'suppressed',
                    'skipped-quota', 'skipped-hours', 'expired'));

-- Seed 1: the dead business line. 01092048333, its +20 form, its 0020 form and
-- the 17 listings rows that carried it all normalize to these digits.
insert into public.suppressed_numbers (digits, reason, source) values
  ('201092048333',
   'dead business line: 01092048333 no longer exists, the published line is 01133892192',
   'manual 2026-12-22')
on conflict (digits) do nothing;

-- Seed 2: everyone who already told us no. The dispatcher records an opt-out as
-- error_message = 'recipient_opted_out' on the queue row, so those people are
-- still sitting in a queue that has not been drained.
with raw as (
  select regexp_replace(coalesce(recipient_phone, ''), '[^0-9]', '', 'g') as d
  from public.whatsapp_queue
  where error_message = 'recipient_opted_out'
),
norm as (
  select distinct
    case
      when d like '00%' then substr(d, 3)
      when length(d) = 11 and d like '0%' then '20' || substr(d, 2)
      when length(d) = 10 and d like '1%' then '20' || d
      else d
    end as digits
  from raw
  where d <> ''
)
insert into public.suppressed_numbers (digits, reason, source)
select digits, 'recipient opted out', 'whatsapp_queue'
from norm
where length(digits) between 9 and 15
on conflict (digits) do nothing;
