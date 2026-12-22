#!/usr/bin/env python3
"""
Prove migration 113 (a requeued row stops at three attempts) on real PostgreSQL.

    python3 scripts/queue/verify-requeue-ceiling.py

Found in production the hour the executor went live: the ingest-tiers failure row
was claimed and requeued on every fire (attempts 0 -> 2 in half an hour) and would
have been claimed forever, starving the 44 rows behind it, because the queue hands
out the highest priority first and a failure row sits at 50.

Proves:
  · attempts 1 and 2 requeue the row, with the reason on it
  · attempt 3 STOPS it: waiting + worker_died + the reason and the attempt count
    in the sentence, which is the owner's 02:30 rule applied to a poisoned row
  · the stopped row is no longer claimable
"""
import os, re, subprocess, sys

SOCK = '/tmp/pgceiling'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MIGRATIONS = [
    'supabase/migrations/20261222_098_work_queue.sql',
    'supabase/migrations/20261222_109_queue_retry_reason.sql',
    'supabase/migrations/20261222_113_requeue_ceiling.sql',
]

def start_pg():
    if os.path.exists(os.path.join(SOCK, '.s.PGSQL.5432')):
        return
    import pgserver
    srv = pgserver.get_server(SOCK); srv.clean_shutdown = False
    globals()['_srv'] = srv

def psql(sql=None, path=None):
    args = ['psql', '-h', SOCK, '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1']
    if path: args += ['-f', path]
    if sql: args += ['-c', sql]
    p = subprocess.run(args, capture_output=True, text=True)
    return p.stdout, p.stderr

def q(sql): return psql(sql)
fails = []
def ok(name, cond, detail=""):
    if cond: print("ok    %s" % name)
    else: fails.append(name); print("FAIL  %s  %s" % (name, str(detail)[:300]))
def accepts(name, sql, needle=None):
    out, err = q(sql)
    ok(name, 'ERROR' not in err and (needle is None or needle in out), (err or out)[:300])
    return out.strip()
def one(sql):
    out, err = q(sql)
    return None if err else out.strip()

start_pg()
for role in ('authenticated', 'service_role', 'anon'):
    q("do $$ begin create role %s; exception when duplicate_object then null; end $$;" % role)
for m in MIGRATIONS:
    out, err = psql(path=os.path.join(ROOT, m))
    if 'ERROR' in err:
        print("migration failed: %s\n%s" % (m, err[:800])); sys.exit(1)

q("delete from public.work_queue;")
q("""insert into public.work_queue (source, source_ref, title, next_action, priority)
     values ('automation_runs','cron:ingest-tiers','ingest-tiers','batch the writes',50);""")

def claim_and_requeue(n):
    claim = accepts("attempt %d claims the row" % n, "select id, claim_token from public.work_queue_claim('executor',1,15,null);")
    m = re.search(r'([0-9a-f-]{36})\s*\|\s*([0-9a-f-]{36})', claim)
    iid, tok = m.group(1), m.group(2)
    return accepts("attempt %d hands it back with the reason" % n,
                   "select status, attempts, stop_reason from public.work_queue_requeue_with_reason('%s','%s','no model answered: the provider is cooling down',null);" % (iid, tok))

r = claim_and_requeue(1)
ok("first failure: still queued", r.split('|')[0] == 'queued', r)
r = claim_and_requeue(2)
ok("second failure: still queued", r.split('|')[0] == 'queued', r)

claim = accepts("attempt 3 claims it", "select id, claim_token from public.work_queue_claim('executor',1,15,null);")
m = re.search(r'([0-9a-f-]{36})\s*\|\s*([0-9a-f-]{36})', claim)
iid, tok = m.group(1), m.group(2)
r = accepts("third failure STOPS it",
            "select status, stop_reason, stop_note, last_failure from public.work_queue_requeue_with_reason('%s','%s','no model answered: the provider is cooling down',null);" % (iid, tok))
ok("status is waiting", r.split('|')[0] == 'waiting', r)
ok("stop reason is worker_died", r.split('|')[1] == 'worker_died', r)
ok("the sentence carries the reason and the count", 'no model answered' in r and 'stopped after 3 attempts' in r, r)
ok("the reason is on the row too", 'no model answered' in r.split('|')[3], r)

r = one("select count(*) from public.work_queue_claim('executor',5,15,null);")
ok("the stopped row is no longer claimable", r == '0', r)

print()
print("FAILURES:", fails if fails else "none")
