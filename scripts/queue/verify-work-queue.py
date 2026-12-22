#!/usr/bin/env python3
"""
Verify migration 098 (the work queue) against a real PostgreSQL, with no
production access: the CHECK constraints, the atomic claim, the lease sweep,
the close contract and the board view.

    pip install pgserver
    python3 scripts/queue/verify-work-queue.py

Written 2026-12-22 with the migration. It is the evidence that the queue
cannot stop silently, which is the one property the whole change is for.
"""
SOCK='/tmp/pgserverdata'


def q(sql):
    p = subprocess.run(['psql','-h',SOCK,'-U','postgres','-d','postgres','-X','-q','-t','-A','-c',sql],
                       capture_output=True, text=True)
    return p.stdout, p.stderr

fails=[]
def ok(name, cond, detail=""):
    if cond: print("ok   ", name)
    else: fails.append(name); print("FAIL ", name, str(detail)[:200])

def refuses(name, sql, needle):
    out, err = q(sql)
    ok(name, 'ERROR' in err and needle in err, err or out)

def accepts(name, sql, needle=None):
    out, err = q(sql)
    ok(name, 'ERROR' not in err and (needle is None or needle in out), (err or out)[:200])
    return out

q("delete from public.work_queue;")

refuses("waiting without a note is refused",
        "insert into public.work_queue (source,source_ref,title,status,stop_reason) values ('v','1','s','waiting','blocked_station');",
        'work_queue_stop_needs_a_reason')
refuses("waiting with a blank note is refused",
        "insert into public.work_queue (source,source_ref,title,status,stop_reason,stop_note) values ('v','2','s','waiting','blocked_station','   ');",
        'work_queue_stop_needs_a_reason')
refuses("waiting with an invented reason is refused",
        "insert into public.work_queue (source,source_ref,title,status,stop_reason,stop_note) values ('v','3','s','waiting','felt_like_it','busy');",
        'work_queue_reason_known')
refuses("done without evidence is refused",
        "insert into public.work_queue (source,source_ref,title,status,stop_reason,stop_note) values ('v','4','s','done','finished','closed');",
        'work_queue_done_needs_evidence')
refuses("claimed without a lease is refused",
        "insert into public.work_queue (source,source_ref,title,status) values ('v','5','s','claimed');",
        'work_queue_claimed_has_a_lease')
refuses("queued with a stop reason is refused",
        "insert into public.work_queue (source,source_ref,title,status,stop_reason,stop_note) values ('v','6','s','queued','blocked_station','x');",
        'work_queue_stop_needs_a_reason')

accepts("waiting with a reason and a sentence is accepted",
        "insert into public.work_queue (source,source_ref,title,status,stop_reason,stop_note,waiting_on) values ('v','7','s','waiting','needs_ahmed_decision','Which pay scheme?','Ahmed');")

q("delete from public.work_queue;")
accepts("three pullable rows",
        "insert into public.work_queue (source,source_ref,title,next_action,priority) values ('v','a','first','do a',0),('v','b','second','do b',5),('v','c','third','do c',0);")
r = accepts("claim 2 for worker-a", "select title from public.work_queue_claim('worker-a',2,30,null);")
ok("claim honours priority", r.index('second') < r.index('first'), r)
r = accepts("worker-b claims the rest", "select title from public.work_queue_claim('worker-b',5,30,null);")
ok("no row is handed out twice", 'third' in r and 'first' not in r and 'second' not in r, r)
r = accepts("worker-c gets nothing", "select count(*) from public.work_queue_claim('worker-c',5,30,null);")
ok("empty claim says zero", re.search(r'\b0\b', r) is not None, r)

row = q("select id, claim_token from public.work_queue where title='first';")[0]
m = re.search(r'([0-9a-f-]{36})\s*\|\s*([0-9a-f-]{36})', row)
iid, tok = m.group(1), m.group(2)
refuses("a wrong claim token cannot close",
        "select public.work_queue_close('%s','00000000-0000-0000-0000-000000000000','done',null,'x',null,'e');" % iid,
        'does not match')
refuses("close waiting without words is refused",
        "select public.work_queue_close('%s','%s','waiting','blocked_station','   ',null,null);" % (iid, tok),
        'needs a sentence')
refuses("close done without evidence is refused",
        "select public.work_queue_close('%s','%s','done',null,'done it',null,null);" % (iid, tok),
        'evidence')
accepts("close waiting with words lands",
        "select status,stop_reason from public.work_queue_close('%s','%s','waiting','blocked_station','The station answers 530.','the station',null);" % (iid, tok),
        'waiting')

row = q("select id, claim_token from public.work_queue where title='second';")[0]
m = re.search(r'([0-9a-f-]{36})\s*\|\s*([0-9a-f-]{36})', row)
accepts("close done with evidence lands",
        "select status,evidence from public.work_queue_close('%s','%s','done',null,'shipped',null,'PR #630');" % (m.group(1), m.group(2)),
        'done')

accepts("an expired claim is inserted",
        "insert into public.work_queue (source,source_ref,title,status,claimed_by,claim_token,claimed_at,lease_expires_at,attempts,next_action) values ('v','d','fourth','claimed','ghost',gen_random_uuid(),now()-interval '2 hours',now()-interval '1 hour',1,'do d');")
r = accepts("lease sweep releases it", "select released,stopped from public.work_queue_release_expired(3);", '1')
r = accepts("the row is pullable again", "select status from public.work_queue where source_ref='d';", 'queued')
accepts("it is claimed again and dies again",
        "update public.work_queue set status='claimed',claimed_by='ghost2',claim_token=gen_random_uuid(),claimed_at=now()-interval '2 hours',lease_expires_at=now()-interval '1 hour',attempts=3 where source_ref='d';")
accepts("third death stops it", "select released,stopped from public.work_queue_release_expired(3);", '1')
r = accepts("and it carries worker_died with a sentence", "select status,stop_reason,stop_note from public.work_queue where source_ref='d';", 'worker_died')
ok("the sentence names the dead worker", 'ghost2' in r, r)

b = accepts("the board reads in one row", "select working,ready,waiting_on_ahmed,waiting_on_outside,finished_today,total from public.work_queue_board;")
print(b)

accepts("upsert keeps one row per (source,ref)",
        "insert into public.work_queue (source,source_ref,title,next_action) values ('v','a','first renamed','do a again') on conflict (source,source_ref) do update set title=excluded.title;")
r = accepts("count after upsert", "select count(*) from public.work_queue where source='v' and source_ref='a';", '1')

print()
print("FAILURES:", fails if fails else "none")

