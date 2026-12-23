# A viewing outlives the lead it was booked for

Decision record, 2026-12-23. Proposed in PR, not applied.

## The failure

On the night of 2026-12-22 into 2026-12-23 a lead cleanup removed 52 rows that
were harness test traffic. Nine `public.viewings` rows went with them, because
`viewings.lead_id` is `references public.leads(id) on delete cascade`
(`supabase/schema.sql` line 801). The nine were test rows too, every visitor
name a probe and every phone in the synthetic block, so nothing real was lost.
The mechanism, however, does not distinguish a probe from a client: delete a
lead that has a real appointment against it and the record that the appointment
happened is gone, with no log of what it said.

Evidence: the daily inventory snapshots of 22 Dec 04:06 and 23 Dec 04:43. Nine
viewing ids present in the first and absent from the second, all nine on leads
in the deleted set. `status_history` records no transitions for them and
`audit_logs` holds no delete events, so the snapshot pair is the only trace.

## The three candidates

**Soft delete on leads (`deleted_at`, every read filters it).**
Nothing cascades; appointments, followups and messages all survive.
What it breaks: every read of `leads` in the system must add the filter or
deleted leads come back as live inventory. In this repo that is the brain
sections, `dashboard-stats.ts`, the lead-timers cron, the digest, the admin
board and the API routes. One missed filter is a silent resurrection, and the
filter has to be right in code written by lanes that have not read this note.

**`ON DELETE RESTRICT`.**
Makes the destruction impossible and forces a decision per lead.
What it breaks: the 37,201-row duplicate-lead cleanup still has to run, and
every one of those rows that has a followup or an appointment now needs its own
handling, so the cleanup becomes row by row. It also does not protect a delete
of a lead that has no children, which is the common case.

**`ON DELETE SET NULL`, keeping the appointment.** Recommended.
The viewing survives with no lead. Everything needed to reattach is already on
the row: `visitor_name`, `visitor_phone`, `scheduled_at`, `property_code`,
`unit_id`, `portfolio_id`, `status`, `notes`, `created_at`.
What it breaks, measured rather than assumed: exactly one call site dereferences
the pointer. `completeViewing` in
`apps/sierra-estates-realty/lib/services/viewing-engine.ts` reads the lead and
writes its stage after marking the viewing complete. `updateRecord` filters with
`.eq('id', id)`, so a null id matches no row and raises nothing: the stage
change would silently do nothing while the completion looked successful. This PR
guards that path and says so in Telegram instead of doing it quietly.
Every other consumer already tolerates a missing lead:
`app/api/admin/viewings/route.ts` reads `viewings` without joining `leads`,
`app/api/admin/viewings/[id]/route.ts` and `app/api/viewing-feedback/route.ts`
both guard with `viewing.leadId ? … : {}`, and `lib/server/lead-timers.ts` keys
on leads, not viewings.

## What ships here

- `supabase/migrations/20261223_124_viewings_lead_fk_set_null.sql`: the FK
  becomes `ON DELETE SET NULL`, idempotently, plus a `viewings_orphaned` view
  that lists what was kept so reattaching is a query and not a hunt.
- The `completeViewing` guard above.
- No backfill, no data change, no row touched.

## What this deliberately does not decide

`public.followups.lead_id` is also `on delete cascade` (line 908) and 3,300
followup rows died the same way on the same night. A followup with no lead is a
reminder with no subject, so `SET NULL` is the wrong answer there: the honest
options are soft delete on leads (which fixes both tables at once) or RESTRICT
on followups. That is a separate decision and it is not taken here.
