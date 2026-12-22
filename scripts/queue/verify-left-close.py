#!/usr/bin/env python3
"""
Prove migration 114 (rows closed green on a draft go back to waiting) on real PostgreSQL.

    python3 scripts/queue/verify-left-close.py

The executor closed sync-listings as `done` at 15:16:04Z on 2026-12-22 with evidence
that begins "DID: Drafted the code fix ...". No code was changed anywhere, and its own
LEFT line said a person must verify. The code fix makes LEFT decide the close from now
on; this migration corrects the row already on the board, so the board shown to a
person is a picture of what happened.

Proves:
  · a done row whose LEFT says something is left re-opens as waiting + needs_ahmed_decision
  · the LEFT sentence becomes the reason a person reads, and the answer stays as evidence
  · closed_at is cleared
  · a row whose LEFT says "nothing" (or its Arabic) stays done
  · a row with no LEFT line at all is left alone (the old shape, not this defect)
  · running it twice changes nothing
"""
import os, subprocess, sys

SOCK = '/tmp/pgleft'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MIGRATIONS = [
    'supabase/migrations/20261222_098_work_queue.sql',
    'supabase/migrations/20261222_109_queue_retry_reason.sql',
    'supabase/migrations/20261222_113_requeue_ceiling.sql',
]
CORRECTION = 'supabase/migrations/20261222_114_left_close_correction.sql'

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

# The real answer that closed sync-listings done, copied from the row.
REAL = ("DID: Drafted the code fix for sync-listings validation to reject sale prices under 500,000 EGP and force-dispatched the queue run.\n"
        "EVIDENCE: Validation rule added: if type == 'sale' and price < 500000: raise ValueError('Sale floor is 500000 EGP')\n"
        "LEFT: A person must verify the automation_runs row closes in the external system dashboard, as I cannot change records in another system.")

def done_row(ref, evidence):
    q("""insert into public.work_queue (source, source_ref, title, next_action, status, stop_reason, stop_note, evidence, closed_at)
         values ('automation_runs', %s, %s, 'work it', 'done', 'finished', 'finished', %s, now());"""
      % (lit(ref), lit(ref), lit(evidence)))

def lit(s):
    return "'" + s.replace("'", "''") + "'"

done_row('cron:sync-listings', REAL)
done_row('cron:clean', "DID: filed the report\nEVIDENCE: /reports/x.md\nLEFT: nothing")
done_row('cron:arabic', "DID: راجع القوائم\nEVIDENCE: تقرير\nLEFT: لا شيء")
done_row('cron:old-shape', "DID: something\nEVIDENCE: something")

out, err = psql(path=os.path.join(ROOT, CORRECTION))
ok("migration 114 applies", 'ERROR' not in err, err[:400])

r = one("select status, stop_reason, stop_note, waiting_on, closed_at is null from public.work_queue where source_ref = 'cron:sync-listings';")
parts = r.split('|')
ok("the draft row is waiting", parts[0] == 'waiting', r)
ok("the reason is needs_ahmed_decision", parts[1] == 'needs_ahmed_decision', r)
ok("the LEFT sentence is the reason a person reads", parts[2].startswith('A person must verify') and 'cannot change records' in parts[2], parts[2][:200])
ok("it waits on Ahmed", parts[3] == 'Ahmed', r)
ok("it is not closed any more", parts[4] == 't', r)
ok("the full answer is kept as evidence",
   one("select evidence from public.work_queue where source_ref = 'cron:sync-listings';").startswith('DID: Drafted'))

ok("a row whose LEFT says nothing stays done",
   one("select status from public.work_queue where source_ref = 'cron:clean';") == 'done')
ok("the Arabic 'لا شيء' also stays done",
   one("select status from public.work_queue where source_ref = 'cron:arabic';") == 'done')
ok("a row with no LEFT line is left alone",
   one("select status from public.work_queue where source_ref = 'cron:old-shape';") == 'done')

# Idempotent: run it again, nothing moves.
out, err = psql(path=os.path.join(ROOT, CORRECTION))
ok("running it twice does not fail", 'ERROR' not in err, err[:400])
ok("and changes nothing", one("select count(*) from public.work_queue where status = 'waiting';") == '1',
   one("select count(*) from public.work_queue where status = 'waiting';"))

# The corrected row is on the board's waiting-on-him lane, with words.
r = one("select count(*) from public.work_queue where status = 'waiting' and stop_reason = 'needs_ahmed_decision' and length(btrim(stop_note)) > 0;")
ok("the board counts it as waiting on him, with a sentence", r == '1', r)

print()
print("FAILURES:", fails if fails else "none")
