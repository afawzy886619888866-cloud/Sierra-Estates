#!/usr/bin/env python3
"""
Prove migration 115 (each row carries its own Arabic) on real PostgreSQL.

    python3 scripts/queue/verify-queue-copy.py

The board is Arabic-first and every row was written by an agent in English, so the
page mixed two languages under an Arabic heading — the owner's own rule at 16:44
broken by his own board. The row now carries both languages and the board picks.

Proves:
  · the three columns exist and a row can hold Arabic next to English
  · work_queue_set_arabic writes one field without clearing the others
  · blank or null means "leave it alone", so a caller cannot erase copy by accident
  · work_queue_copy_gap names prose rows that have no Arabic
  · a job name (cron:sync-listings) is an identifier, not copy: it is not a gap
  · the gap closes when the Arabic is written, which is what makes the count worth
    showing on the board
"""
import os, subprocess, sys

SOCK = '/tmp/pgcopy'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MIGRATIONS = [
    'supabase/migrations/20261222_098_work_queue.sql',
    'supabase/migrations/20261222_109_queue_retry_reason.sql',
    'supabase/migrations/20261222_113_requeue_ceiling.sql',
    'supabase/migrations/20261222_114_left_close_correction.sql',
    'supabase/migrations/20261222_115_queue_arabic_copy.sql',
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

cols = one("select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name = 'work_queue' and column_name in ('title_ar','next_action_ar','stop_note_ar');")
ok("the three Arabic columns exist", cols == 'next_action_ar,stop_note_ar,title_ar', cols)

q("delete from public.work_queue;")

def row(ref, title, next_action, stop_note, status='queued'):
    out, err = q("""insert into public.work_queue (source, source_ref, title, next_action, stop_note, stop_reason, status)
         values ('automation_runs', %s, %s, %s, %s, %s, %s);"""
      % (lit(ref), lit(title), lit(next_action), lit(stop_note),
         "'needs_ahmed_decision'" if status == 'waiting' else 'NULL',
         lit(status) if status != 'queued' else "'queued'"))
    if 'ERROR' in err:
        print('insert failed for %s: %s' % (ref, err[:300]))

def lit(s):
    if s is None: return 'NULL'
    return "'" + s.replace("'", "''") + "'"

def ident(ref):
    return one("select id from public.work_queue where source_ref = %s;" % lit(ref))

row('cron:sync-listings', 'sync-listings', 'fix the validation', None)
row('seed:pay', 'Pay scheme decided, so the job posts can go out', None,
    'Which pay scheme is the real offer: base only, base plus commission, or commission only?', 'waiting')
row('seed:done', 'A row already in both languages', 'do the thing', None)

# 1. The identifier row is a gap only for its prose field, never for its title.
ok("a job name is not counted as missing Arabic",
   one("select coalesce(bool_or(title_missing), false) from public.work_queue_copy_gap where source_ref = 'cron:sync-listings';") == 'f')
ok("its next_action IS counted",
   one("select bool_or(next_action_missing) from public.work_queue_copy_gap where source_ref = 'cron:sync-listings';") == 't')
ok("a prose title with no Arabic is a gap",
   one("select bool_or(title_missing) from public.work_queue_copy_gap where source_ref = 'seed:pay';") == 't')

gap_before = int(one("select count(*) from public.work_queue_copy_gap;"))

# 2. Write Arabic; blanks leave the other fields alone.
q("select public.work_queue_set_arabic('%s', 'طابور الشغل: الأجر', NULL, NULL);" % ident('seed:pay'))
r = one("select title_ar, stop_note_ar is null from public.work_queue where source_ref = 'seed:pay';")
ok("title_ar is written", r.split('|')[0] == 'طابور الشغل: الأجر', r)
ok("stop_note_ar is untouched by a null argument", r.split('|')[1] == 't', r)

q("select public.work_queue_set_arabic('%s', NULL, NULL, 'أنهي شكل أجر هو العرض الحقيقي؟');" % ident('seed:pay'))
r = one("select title_ar, stop_note_ar from public.work_queue where source_ref = 'seed:pay';")
ok("stop_note_ar is written", r.split('|')[1].startswith('أنهي'), r)
ok("the title survives a later call that only fills the note", r.split('|')[0] == 'طابور الشغل: الأجر', r)

q("select public.work_queue_set_arabic('%s', '   ', '', '   ');" % ident('seed:pay'))
ok("blank arguments change nothing",
   one("select title_ar from public.work_queue where source_ref = 'seed:pay';") == 'طابور الشغل: الأجر')

# 3. The gap shrinks as the Arabic lands, which is what makes the number useful.
gap_mid = int(one("select count(*) from public.work_queue_copy_gap;"))
ok("the gap count falls when a row is translated", gap_mid < gap_before, "%s -> %s" % (gap_before, gap_mid))

q("select public.work_queue_set_arabic('%s', NULL, 'صلّح التحقق', NULL);" % ident('cron:sync-listings'))
ok("translating the last prose field closes that row's gap",
   one("select count(*) from public.work_queue_copy_gap where source_ref = 'cron:sync-listings';") == '0')

# 4. A fully bilingual row never appears in the gap.
q("select public.work_queue_set_arabic('%s', 'صف في اللغتين', 'اعمل الشغل', NULL);" % ident('seed:done'))
ok("a row in both languages is not a gap",
   one("select count(*) from public.work_queue_copy_gap where source_ref = 'seed:done';") == '0')

# 5. Reading the board's own payload shape: both languages come back on the row.
r = one("select title || ' :: ' || title_ar from public.work_queue where source_ref = 'seed:done';")
ok("the row carries both languages side by side", ' :: ' in r and 'صف في اللغتين' in r, r)

# 6. Migration 117 clears the first batch so it can be redone under the register
# rule. It must clear the Arabic and nothing else.
before_titles = one("select count(*) from public.work_queue where title is not null;")
out, err = psql(path=os.path.join(ROOT, 'supabase/migrations/20261222_117_reclear_arabic_copy.sql'))
ok("migration 117 applies", 'ERROR' not in err, err[:300])
ok("no row keeps Arabic after it",
   one("select count(*) from public.work_queue where title_ar is not null or next_action_ar is not null or stop_note_ar is not null;") == '0')
ok("every row keeps its English",
   one("select count(*) from public.work_queue where title is not null;") == before_titles)
ok("the gap view shows them again, which is how they get redone",
   int(one("select count(*) from public.work_queue_copy_gap;")) > 0)

# 7. Migration 118 clears only the rows that came back in Modern Standard Arabic.
q("update public.work_queue set title_ar = 'بلاغ بغل في أداة الـ Sheets للـ team، بموافقته', stop_note_ar = 'الشخص يجب أن ينسخ هذه المسودة' where source_ref = 'seed:pay';")
q("update public.work_queue set title_ar = 'طابور الشغل', next_action_ar = 'صلّح التحقق' where source_ref = 'seed:done';")
out, err = psql(path=os.path.join(ROOT, 'supabase/migrations/20261222_118_reclear_msa_copy.sql'))
ok("migration 118 applies", 'ERROR' not in err, err[:300])
ok("the MSA row loses its Arabic",
   one("select count(*) from public.work_queue where source_ref = 'seed:pay' and (title_ar is not null or stop_note_ar is not null);") == '0')
ok("a row that reads like him keeps its Arabic",
   one("select title_ar from public.work_queue where source_ref = 'seed:done';") == 'طابور الشغل')
ok("the cleared row is back in the gap, which is how it gets redone",
   one("select count(*) from public.work_queue_copy_gap where source_ref = 'seed:pay';") == '1')
ok("the row that reads like him is NOT dragged back into the gap",
   one("select count(*) from public.work_queue_copy_gap where source_ref = 'seed:done';") == '0')
# 8. Migration 119: a translation that is the source sentence is not a translation.
# Proven on its own two rows so the earlier steps cannot leave state in the way.
q("delete from public.work_queue;")
q("insert into public.work_queue (source, source_ref, title, title_ar) values "
  "('automation_runs','copy:en','Automation blockers: two fixed, two waiting on his yes',"
  "'Automation blockers: two fixed, two waiting on his yes');")
q("insert into public.work_queue (source, source_ref, title, title_ar) values "
  "('automation_runs','copy:ar','طابور شغل واحد: البوتات تسحب منه','طابور شغل واحد: البوتات تسحب منه');")
out, err = psql(path=os.path.join(ROOT, 'supabase/migrations/20261223_119_arabic_must_differ.sql'))
ok("migration 119 applies", 'ERROR' not in err, err[:300])
ok("a copy that equals the English is cleared",
   one("select title_ar is null from public.work_queue where source_ref = 'copy:en';") == 't')
ok("and it comes back into the gap, so it is retried",
   one("select count(*) from public.work_queue_copy_gap where source_ref = 'copy:en';") == '1')
ok("a row whose Arabic equals an Arabic source is left alone",
   one("select title_ar from public.work_queue where source_ref = 'copy:ar';") == 'طابور شغل واحد: البوتات تسحب منه')
ok("and that row is not dragged into the gap",
   one("select count(*) from public.work_queue_copy_gap where source_ref = 'copy:ar';") == '0')

# 9. The same rule on the other two columns. An Arabic source that matches its copy is
# not a missing translation: clearing it would put the row in the gap for ever, because
# every retry produces the same equal string.
q("delete from public.work_queue;")
q("insert into public.work_queue (source, source_ref, title, title_ar, next_action, next_action_ar) values "
  "('automation_runs','copy:ar2','طابور شغل واحد','طابور شغل واحد','صلّح التحقق','صلّح التحقق');")
out, err = psql(path=os.path.join(ROOT, 'supabase/migrations/20261223_119_arabic_must_differ.sql'))
ok("migration 119 re-applies", 'ERROR' not in err, err[:300])
ok("an Arabic source keeps its Arabic next_action",
   one("select next_action_ar from public.work_queue where source_ref = 'copy:ar2';") == 'صلّح التحقق')
ok("and that row is not dragged into the gap",
   one("select count(*) from public.work_queue_copy_gap where source_ref = 'copy:ar2';") == '0')

print()
print("FAILURES:", fails if fails else "none")
