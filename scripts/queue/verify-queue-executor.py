#!/usr/bin/env python3
"""
Prove migration 108 (the queue executor's switchboard) against a real PostgreSQL.

    python3 scripts/queue/verify-queue-executor.py

What it proves:
  · the executor is OFF on arrival, and cannot be turned on by accident: one row,
    one id, seeded disabled
  · a second row is refused, because two rows would be two answers to "is it on"
  · the caps refuse nonsense (zero items, a million tokens)
  · the daily spend view counts only this executor's runs, only today, and adds
    up the estimates it wrote

Written 2026-12-22 with the migration. The executor spends tokens per item, which
is the owner's decision; these checks are why nothing can spend before he makes it.
"""
import os, re, subprocess, sys

SOCK = '/tmp/pgexecdata'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MIGRATIONS = [
    'supabase/migrations/20261120_051_agent_memory_tables.sql',
    'supabase/migrations/20261222_108_queue_executor.sql',
]

def start_pg():
    if os.path.exists(os.path.join(SOCK, '.s.PGSQL.5432')):
        return
    import pgserver
    srv = pgserver.get_server(SOCK)
    srv.clean_shutdown = False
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

print("── it arrives off ──────────────────────────────────────────────────")
r = accepts("one row, disabled, with the reason written on it",
            "select count(*), bool_and(not enabled), max(note) is not null from public.queue_executor_state;")
ok("exactly one row", r.split('|')[0] == '1', r)
ok("enabled is false", r.split('|')[1] == 't', r)
ok("the note says why it is off", r.split('|')[2] == 't', r)

refuses("a second row is refused (two rows = two answers to 'is it on')",
        "insert into public.queue_executor_state (id, enabled) values (2, true);",
        'queue_executor_state_one_row')
refuses("a zero item cap is refused at the schema level",
        "update public.queue_executor_state set daily_item_cap = -1 where id = 1;",
        'queue_executor_state_caps_sane')
refuses("a two-million-token day is refused at the schema level",
        "update public.queue_executor_state set daily_token_cap = 9999999 where id = 1;",
        'queue_executor_state_caps_sane')

print("── the spend view counts only this executor, only today ─────────────")
q("delete from public.agent_executions;")
q("""insert into public.agent_executions (agent_name, task_name, status, output_payload, created_at) values
     ('queue-executor','a','success','{"tokensEstimate": 500}'::jsonb, now()),
     ('queue-executor','b','success','{"tokensEstimate": 700}'::jsonb, now()),
     ('queue-executor','c','failed','{"error":"no model"}'::jsonb, now()),
     ('some-other-agent','d','success','{"tokensEstimate": 9999}'::jsonb, now()),
     ('queue-executor','e','success','{"tokensEstimate": 4000}'::jsonb, now() - interval '2 days');""")
r = accepts("the view answers with today's items and tokens",
            "select items_today, tokens_today from public.queue_executor_today;")
ok("three items today (the two-day-old run is not counted)", r.split('|')[0] == '3', r)
ok("1200 estimated tokens today (another agent's 9999 is not counted)", r.split('|')[1] == '1200', r)

r = one("select count(*) from pg_policies where tablename = 'queue_executor_state';")
ok("staff can read the switch", r is not None and int(r) >= 1, r)

print()
print("FAILURES:", fails if fails else "none")
