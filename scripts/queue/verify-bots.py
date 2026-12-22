#!/usr/bin/env python3
"""
Verify migration 099 (retire the dead bots) against a real PostgreSQL, with
no production access: the status constraint, the pulse guard, the reason
written on the row, and bot_fleet_health.

    pip install pgserver
    python3 scripts/queue/verify-bots.py

Written 2026-12-22 with the migration. It is the evidence that a retired bot
is marked rather than deleted, and that a bot which came back to life between
the read and the migration is left alone.
"""
import re, subprocess
SOCK='/tmp/pgserverdata'
def q(sql):
    p = subprocess.run(['psql','-h',SOCK,'-U','postgres','-d','postgres','-X','-q','-t','-A','-c',sql],
                       capture_output=True, text=True)
    return p.stdout, p.stderr
fails=[]
def ok(name, cond, detail=""):
    if cond: print("ok   ", name)
    else: fails.append(name); print("FAIL ", name, str(detail)[:300])

q("drop view if exists public.bot_fleet_health; drop table if exists public.system_status;")
q("""create table public.system_status (
    id text primary key,
    status text default 'idle' check (status in ('active','syncing','error','idle','offline')),
    last_pulse timestamptz, last_error text, last_command text, last_command_at timestamptz,
    last_command_by text, last_config_update timestamptz, last_config_updated_by text,
    enabled boolean default true, logs jsonb default '[]'::jsonb, config jsonb default '{}'::jsonb,
    stats jsonb default '{}'::jsonb,
    created_at timestamptz default now() not null, updated_at timestamptz default now() not null);""")

frozen = ['whatsapp-agent','liela-bot','whatsapp-scraper','n8n-orchestrator','scribe-agent','curator-agent','closer-agent','matchmaker-agent','property-finder-bot','mass-blast-bot']
vals = ",".join("('%s','active','2026-10-31T00:29:22Z',true)" % i for i in frozen)
live = [("memory-engine-bot","active","2026-11-30T18:48:31Z"),("paced-outreach-bot","idle","2026-12-18T22:56:17Z"),
        ("scribe-guardian","active","2026-12-18T22:31:40Z"),("curator-guardian","active","2026-12-18T22:05:44Z"),
        ("atlas-sync-guardian","active","2026-12-18T22:50:58Z"),("antigravity-closer-guardian","active","2026-12-18T22:45:47Z"),
        ("ops-watchdog","active","2026-12-18T22:45:45Z"),("whatsapp_node","active","2026-12-20T13:42:13Z"),
        ("fresh-bot","active","2026-12-22T06:00:00Z")]
vals += "," + ",".join("('%s','%s','%s',true)" % v for v in live)
q("insert into public.system_status (id,status,last_pulse,enabled) values " + vals + ";")

sql = open('/tmp/repo/supabase/migrations/20261222_099_retire_dead_bots.sql').read()
out, err = q(sql)
ok("migration applies", 'ERROR' not in err, err)

out, _ = q("select count(*) from public.system_status where status='retired';")
ok("exactly the 10 frozen bots are retired", out.strip() == '10', out)
out, _ = q("select count(*) from public.system_status where status='retired' and enabled;")
ok("retired rows are disabled", out.strip() == '0', out)
out, _ = q("select last_error from public.system_status where id='whatsapp-agent';")
ok("the reason is written on the row", 'retired 2026-12-22' in out and '2026-10-31' in out, out)
out, _ = q("select last_pulse from public.system_status where id='whatsapp-agent';")
ok("the pulse is left alone (no painting over the truth)", '2026-10-31' in out, out)
out, _ = q("select count(*) from public.system_status where status <> 'retired';")
ok("the other 9 rows are untouched", out.strip() == '9', out)
out, _ = q("select health from public.bot_fleet_health where id='fresh-bot';")
ok("a bot pulsed today reads alive", out.strip() == 'alive', out)
out, _ = q("select health from public.bot_fleet_health where id='whatsapp_node';")
ok("a bot silent 2 days reads stale", out.strip() == 'stale', out)
out, _ = q("select health from public.bot_fleet_health where id='memory-engine-bot';")
ok("a bot silent 3 weeks reads frozen", out.strip() == 'frozen', out)
out, _ = q("select health from public.bot_fleet_health where id='whatsapp-agent';")
ok("a retired bot reads retired", out.strip() == 'retired', out)
q("insert into public.system_status (id,status) values ('never-pulsed','idle');")
out, _ = q("select health from public.bot_fleet_health where id='never-pulsed';")
ok("a row with no pulse reads never", out.strip() == 'never', out)

out, err = q(sql)
ok("migration re-applies (idempotent)", 'ERROR' not in err, err)
out, _ = q("select count(*) from public.system_status where status='retired';")
ok("re-applying retires nothing more", out.strip() == '10', out)

# a live bot must never be retired even if it is in the list
q("update public.system_status set status='active', last_pulse=now() where id='whatsapp-agent';")
q(sql)
out, _ = q("select status from public.system_status where id='whatsapp-agent';")
ok("the pulse guard protects a bot that came back", out.strip() == 'active', out)

print()
print("FAILURES:", fails if fails else "none")
