# Supabase IO evidence, 2026-12-22

Hand-written. This file is not generated and must not be regenerated: `agents/run-agent.mjs`
writes the other reports in this directory and would erase this one. Written by the workflow
lane on the evening of 2026-12-22, from rows read that day.

Four symptoms, in the order they happened. Each one is quoted as it was seen, with its time
and with what it proves. None of them is a code defect, and the last section says why.

## 1. The ingest run abandoned at 13:27Z

Row `7bbd8a6d-716c-4fc8-818f-ae1feab8d620` in `tier_ingest_runs`: mode live, trigger cron,
started 2026-12-22T13:27:35.589+00, finished 2026-12-22T13:33:13.441+00, status `abandoned`.
Its only text:

> abandoned: the run never reported an outcome within 5 min (worker killed, Cloudflare 1102
> class); closed by the dispatcher sweep, not by the job

`report` is null, every counter is zero, and the run had no trail of its own. What it proves:
the isolate was destroyed mid-run, and everything the job had collected in memory died with
it. The line above is the sweep's inference, not the job's account of itself.

## 2. The statement timeouts at 16:54Z on 21 December

Row in `automation_runs` for `ingest-tiers`, 2026-12-21T16:54:38Z, status `partial`, warning
verbatim:

> brokers: fetch failed - broker pool read failed: canceling statement due to statement timeout

That is the database's own wording, SQLSTATE 57014, on a plain 500-row page over `listings` -
not a heavy query. What it proves: Postgres was cancelling ordinary reads before they finished.

## 3. The five-minute ingest kills

Run started 2026-12-22T15:20:04.051+00. Its own progress trail, in order: `dedupe-index`
15:20:04.242, `owners` 15:20:10.861, `writes` 15:20:11.388, `owners-done` 15:20:11.585,
`property_finder` 15:20:11.750, `writes` 15:20:15.797, `property_finder-done` 15:20:23.292,
`brokers` 15:20:23.449 - and then nothing until the sweep closed it at 15:25:28.583. Total
5 min 24 s. The same job's successful runs that morning took 16 s and 18 s, with the same
six-page dedupe read. What it proves: work that used to finish in sixteen seconds could no
longer finish in five minutes, and the phase it stopped in was not the phase anybody guessed.

## 4. The dashboard refusing to boot, 18:02Z

The Supabase SQL editor, at `/dashboard/project/tyubilswpgmyjiaiyogh/sql/new`, returned this
instead of the editor, on two separate loads, with a third navigation timing out at 30 s:

> Taking longer than expected? Try clearing your browser cookies and reloading the page. If
> the problem persists, contact support@supabase.io.

No query was issued and no statement was running: the read never happened. What it proves:
the failure is above the SQL layer. Supabase's own application could not load for a project
whose database had answered a query four hours earlier, so the thing that is exhausted is not
the query planner and not our code.

## The conclusion

A Free Nano with 0.5 GB of RAM carrying a 223 MB `listings` table, with the disk IO budget at
96 percent and roughly a gigabyte a day of churn, produces all four of these - a killed
isolate, cancelled statements, work that no longer fits in its window, and a dashboard that
cannot boot - and none of the four is a code defect.
