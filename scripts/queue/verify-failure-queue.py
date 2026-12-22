#!/usr/bin/env python3
"""
Prove migration 105 (a failure becomes a queue row) against a real PostgreSQL.

    python3 scripts/queue/verify-failure-queue.py

What it proves, in the order the owner asked for it:
  · a failure APPEARS on the queue with the error and the one line to act on
  · it stays ONE row while it keeps failing, with the attempt counter climbing
  · a success CLOSES it, with the success run id as evidence
  · a pipeline that fails again REOPENS the same row and keeps counting
  · a claimed row is never re-queued under the bot that holds it
  · the two shapes a failure can take: queued (a bot can fix it) and
    waiting + blocked_station (no bot can, and the row says so)

Written 2026-12-22 with the migration. Before it, the failure landed in
automation_runs and failed_orchestrations, which no bot reads: 60 failed rows
in the 7-day ledger against 12 DLQ rows in total, and 21 of ingest-tiers' 34
runs failed with no DLQ row at all.
"""
import os
import re
import subprocess
import sys
import time

SOCK = '/tmp/pgfaildata'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
M098 = os.path.join(ROOT, 'supabase/migrations/20261222_098_work_queue.sql')
M101 = os.path.join(ROOT, 'supabase/migrations/20261222_105_failure_queue.sql')


def start_pg():
    if os.path.exists(os.path.join(SOCK, '.s.PGSQL.5432')):
        return
    import pgserver
    srv = pgserver.get_server(SOCK)
    srv.clean_shutdown = False
    globals()['_srv'] = srv


def psql(sql=None, path=None):
    args = ['psql', '-h', SOCK, '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1']
    if path:
        args += ['-f', path]
    if sql:
        args += ['-c', sql]
    p = subprocess.run(args, capture_output=True, text=True)
    return p.stdout, p.stderr


def q(sql):
    return psql(sql)


fails = []


def ok(name, cond, detail=""):
    if cond:
        print("ok    %s" % name)
    else:
        fails.append(name)
        print("FAIL  %s  %s" % (name, str(detail)[:300]))


def accepts(name, sql, needle=None):
    out, err = q(sql)
    ok(name, 'ERROR' not in err and (needle is None or needle in out), (err or out)[:300])
    return out.strip()


def refuses(name, sql, needle):
    out, err = q(sql)
    ok(name, 'ERROR' in err and needle in err, (err or out)[:300])


def one(sql):
    """One row, pipe-separated, from a single-row select."""
    out, err = q(sql)
    if err:
        return None
    return out.strip()


start_pg()
# The migrations carry Supabase's RLS policies, which name the `authenticated`
# role. A bare PostgreSQL has no such role, so it is created first; the policies
# themselves are irrelevant to what this script proves.
for role in ('authenticated', 'service_role', 'anon'):
    q("do $$ begin create role %s; exception when duplicate_object then null; end $$;" % role)
for path in (M098, M101):
    out, err = psql(path=path)
    # NOTICEs (idempotent "already exists") arrive on stderr too; only an ERROR
    # means the migration did not apply.
    if 'ERROR' in err:
        print("migration failed: %s\n%s" % (path, err[:800]))
        sys.exit(1)

q("delete from public.work_queue;")

print("── the failure appears ─────────────────────────────────────────────")
r = accepts(
    "a failing job lands on the queue with the error and the action",
    """select status, failure_count, title, detail, next_action from public.work_queue_fail(
         'sync-listings',
         'column l.location does not exist',
         'A column or table the job reads is missing in production: apply the migration that adds it',
         'queued', null);""",
)
ok("status is queued (a bot can fix it)", r.split('|')[0] == 'queued', r)
ok("failure_count starts at 1", r.split('|')[1] == '1', r)
ok("the row carries the error", 'column l.location does not exist' in r, r)
ok("the row carries the next action", 'apply the migration' in r, r)

print("── it stays one row while it keeps failing ─────────────────────────")
q("""select public.work_queue_fail('sync-listings','column l.location does not exist','apply the migration','queued',null);""")
q("""select public.work_queue_fail('sync-listings','column l.location does not exist again','apply the migration','queued',null);""")
r = one("select count(*), max(failure_count) from public.work_queue where source='automation_runs' and source_ref='cron:sync-listings';")
ok("three failures are ONE row with failure_count=3", r == '1|3', r)

print("── a success closes it with the run id as evidence ─────────────────")
r = accepts(
    "the success closes the row",
    "select status, stop_reason, stop_note, evidence from public.work_queue_resolve_failure('sync-listings','run-50898712663');",
)
ok("status is done", r.split('|')[0] == 'done', r)
ok("the note counts the failures", 'after 3 failures' in r, r)
ok("the evidence is the success run id", 'run-50898712663' in r, r)
r = one("select coalesce((public.work_queue_resolve_failure('sync-listings','run-2')).status,'none');")
ok("a second resolve is a no-op", r == 'none', r)

print("── failing again reopens the same row ──────────────────────────────")
r = accepts(
    "the same pipeline fails again",
    "select status, failure_count, evidence, closed_at from public.work_queue_fail('sync-listings','a new error','fix it','queued',null);",
)
ok("status is queued again", r.split('|')[0] == 'queued', r)
ok("the counter continues at 4", r.split('|')[1] == '4', r)
ok("the old evidence is cleared", r.split('|')[2] == '', r)
ok("closed_at is cleared", r.split('|')[3] == '', r)
r = one("select count(*) from public.work_queue where source='automation_runs';")
ok("still one row for the pipeline", r == '1', r)

print("── a failure no bot can fix says so ────────────────────────────────")
r = accepts(
    "a 522 handoff is waiting on the station, not queued",
    """select status, stop_reason, stop_note, waiting_on from public.work_queue_fail(
         'research-sweep','Handoff answered HTTP 522 - error code: 522',
         'The runner, not the job, is the blocker: check the origin and the router',
         'waiting','blocked_station');""",
)
ok("status is waiting", r.split('|')[0] == 'waiting', r)
ok("the stop reason is blocked_station", r.split('|')[1] == 'blocked_station', r)
ok("the row carries a sentence", len(r.split('|')[2]) > 20, r)
refuses("a waiting failure with no stop reason is refused",
        "select public.work_queue_fail('x','boom','do it','waiting',null);", 'needs a stop reason')
refuses("a failure with no error text is refused",
        "select public.work_queue_fail('x','   ','do it','queued',null);", 'no error text')

print("── a claimed row keeps its claim when it fails again ───────────────")
claim = accepts("a bot claims the queued failure", "select id, claim_token from public.work_queue_claim('bot-a',1,45,null);")
m = re.search(r'([0-9a-f-]{36})\s*\|\s*([0-9a-f-]{36})', claim)
iid, tok = m.group(1), m.group(2)
r = accepts("it fails again while claimed",
            "select status, failure_count, claimed_by from public.work_queue_fail('sync-listings','a third error','fix it','queued',null);")
ok("status stays claimed", r.split('|')[0] == 'claimed', r)
ok("failure_count climbs to 5 (claiming does not count as a failure)", r.split('|')[1] == '5', r)
ok("the claim is not stolen", r.split('|')[2] == 'bot-a', r)
r = accepts("the success closes it and names the claimer",
            "select status, stop_note from public.work_queue_resolve_failure('sync-listings','run-9');")
ok("closed as done", r.split('|')[0] == 'done', r)
ok("the note records the claimer", 'was claimed by bot-a' in r, r)
r = one("select claimed_by is null from public.work_queue where id='%s';" % iid)
ok("the claim is released on close", r == 't', r)

print()
print("final rows:")
print(q("select source_ref, status, failure_count, attempts, coalesce(stop_reason,'-'), left(coalesce(detail,''),34), left(coalesce(evidence,''),14) from public.work_queue order by source_ref;")[0])
print("FAILURES:", fails if fails else "none")
