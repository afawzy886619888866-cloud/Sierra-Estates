#!/usr/bin/env python3
"""
Prove migration 109 (a requeued row carries why) against a real PostgreSQL.

    python3 scripts/queue/verify-queue-retry.py

The owner's instruction was "go back to each bot so each one knows what did not
work and does it". A row that goes back on the queue with no reason is a bot
retrying blind: same prompt, same wall, one attempt closer to worker_died.

What this proves:
  · a requeue without a reason is REFUSED (that refusal is the point)
  · a requeue with a reason stamps the row: reason, time, and what the attempt produced
  · the next claim returns all three, so the next prompt can be informed
  · the claim token still guards it: a stranger cannot requeue someone's row
  · attempts climbs, so the worker_died rule keeps working
"""
import os, re, subprocess, sys

SOCK = '/tmp/pgretrydata'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MIGRATIONS = [
    'supabase/migrations/20261222_098_work_queue.sql',
    'supabase/migrations/20261222_109_queue_retry_reason.sql',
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

def refuses(name, sql, needle):
    out, err = q(sql)
    ok(name, 'ERROR' in err and needle in err, (err or out)[:300])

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
accepts("a row for a worker to take",
        "insert into public.work_queue (source, source_ref, title, next_action, lane) values ('v','1','Draft the credit reply','Draft it','listings-growth');")
claim = accepts("a worker claims it", "select id, claim_token from public.work_queue_claim('worker-a',1,15,null);")
m = re.search(r'([0-9a-f-]{36})\s*\|\s*([0-9a-f-]{36})', claim)
iid, tok = m.group(1), m.group(2)

refuses("a requeue with no reason is refused",
        "select public.work_queue_requeue_with_reason('%s','%s','   ',null);" % (iid, tok),
        'needs a reason')
refuses("a stranger cannot requeue it",
        "select public.work_queue_requeue_with_reason('%s','00000000-0000-0000-0000-000000000000','x',null);" % iid,
        'does not match')

r = accepts("the worker hands it back with the reason and what it produced",
            "select status, attempts, last_failure, last_output is not null, last_failure_at is not null from public.work_queue_requeue_with_reason('%s','%s','the model answered with a refusal and no draft','DID: nothing. LEFT: needs the credit thread.');" % (iid, tok))
ok("status is queued again", r.split('|')[0] == 'queued', r)
ok("attempts reads 1: the claim counted the first attempt", r.split('|')[1] == '1', r)
ok("the reason is on the row", 'refusal and no draft' in r, r)
ok("the time is stamped", r.split('|')[4] == 't', r)
ok("what it produced is kept", r.split('|')[3] == 't', r)

claim2 = accepts("the next worker claims it again", "select id, claim_token, attempts, last_failure, left(last_output,20) from public.work_queue_claim('worker-b',1,15,null);")
ok("the claim carries the reason, so the prompt can too", 'refusal and no draft' in claim2, claim2)
ok("the claim carries the previous output", 'DID: nothing' in claim2, claim2)
ok("attempts reads 2 on the second claim", '|2|' in claim2, claim2)

r = one("select count(*) from public.work_queue where source='v';")
ok("still one row for the item", r == '1', r)

print()
print("FAILURES:", fails if fails else "none")
