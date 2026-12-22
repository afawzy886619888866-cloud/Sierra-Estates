/**
 * Render agents/registry.json as the one table he reads.
 *
 * He asked for the bots as a list he can read at a glance, and he reads tables
 * as screenshots (his rule, 22 December 02:02). So the registry is the source
 * and this is the page: one row per bot, grouped by layer, with what it does
 * now, when it runs, whether it pulls from the queue, the verdict, and what
 * changed today.
 *
 *   npx tsx scripts/queue/render-registry.mts --out /tmp/registry.html
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const REGISTRY = path.join(ROOT, 'agents', 'registry.json');

const args = process.argv.slice(2);
const arg = (name: string, fallback: string): string => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const out = arg('--out', '/tmp/registry.html');
/** Render a slice of the table so each image stays legible on a phone. */
const from = Number(arg('--from', '1'));
const to = Number(arg('--to', '999'));

interface Row {
  id: string;
  what: string;
  should: string;
  when: string;
  out: string;
  queue: string;
  verdict: string;
  now: string;
  changed: string;
}

const data = JSON.parse(fs.readFileSync(REGISTRY, 'utf8')) as {
  read_at: string;
  groups: Array<{ key: string; ar: string; en: string; note: string; rows: Row[] }>;
};

const VERDICT: Record<string, { ar: string; cls: string }> = {
  running: { ar: 'شغال', cls: 'v-run' },
  fix: { ar: 'محتاج إصلاح', cls: 'v-fix' },
  blocked: { ar: 'متوقف على المحطة', cls: 'v-blocked' },
  merge: { ar: 'مدموج', cls: 'v-merge' },
  retire: { ar: 'اتشال من السجل', cls: 'v-retire' },
  retired: { ar: 'مقفول retired', cls: 'v-retired' },
  start: { ar: 'مش متفعل', cls: 'v-start' },
};

const QUEUE: Record<string, string> = {
  schedule: 'مجدول',
  pulls: 'بيسحب',
  none: 'لأ',
  manual: 'يدوي',
};

const esc = (s: string): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let n = 0;
const body = data.groups
  .map((g) => {
    const rows = g.rows
      .map((r) => {
        n += 1;
        if (n < from || n > to) return '';
        const v = VERDICT[r.verdict] ?? { ar: r.verdict, cls: '' };
        return `<tr>
  <td class="num">${n}</td>
  <td class="who"><div class="id" dir="ltr">${esc(r.id)}</div><div class="what">${esc(r.what)}</div><div class="should">المفروض: ${esc(r.should)}</div></td>
  <td class="now">${esc(r.now)}</td>
  <td class="when">${esc(r.when)}</td>
  <td class="q">${esc(QUEUE[r.queue] ?? r.queue)}</td>
  <td><span class="chip ${v.cls}">${esc(v.ar)}</span></td>
  <td class="changed">${esc(r.changed)}</td>
</tr>`;
      })
      .join('');
    if (!rows.trim()) return '';
    return `<tr class="group"><td colspan="7"><span class="gar">${esc(g.ar)}</span><span class="gen">${esc(g.en)}</span><span class="gnote">${esc(g.note)}</span></td></tr>${rows}`;
  })
  .join('');

const counts = data.groups.flatMap((g) => g.rows).reduce<Record<string, number>>((acc, r) => {
  acc[r.verdict] = (acc[r.verdict] ?? 0) + 1;
  return acc;
}, {});

const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
body{margin:0;background:#0b1220;color:#e8eef8;font-family:'Cairo','Inter',system-ui,sans-serif}
.page{padding:18px 20px 22px}
h1{font-size:22px;margin:0 0 4px}
.sub{color:#93a1b8;font-size:12.5px;margin:0 0 14px}
.cards{display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap}
.card{background:#121b2c;border:1px solid rgba(201,169,97,.28);border-radius:12px;padding:9px 14px;min-width:110px}
.card b{display:block;font-size:22px;line-height:1}
.card span{font-size:11px;color:#93a1b8}
.v-run b{color:#4fb286}.v-fix b{color:#e0a44a}.v-blocked b{color:#7b879b}
.v-retired b,.v-retire b{color:#6f7c92}.v-start b{color:#43a9a3}.v-merge b{color:#5b8fd6}
table{width:100%;border-collapse:collapse;font-size:11.5px;table-layout:fixed}
th{position:sticky;top:0;background:#162034;color:#c9a961;font-weight:600;font-size:11px;text-align:right;padding:7px 6px;border-bottom:1px solid rgba(201,169,97,.35)}
td{padding:5px 6px;border-bottom:1px solid rgba(255,255,255,.06);vertical-align:top;line-height:1.45}
col.c1{width:26px}col.c2{width:26%}col.c3{width:22%}col.c4{width:12%}col.c5{width:7%}col.c6{width:9%}col.c7{width:16%}
.num{color:#5d6a80;font-variant-numeric:tabular-nums}
.id{font-weight:700;color:#fff;font-size:11.5px}
.what{color:#c7d3e5}
.should{color:#7f8ea6;font-size:10.5px;margin-top:2px}
.now{color:#a9b6c9}
.when{color:#8fa0b8}
.q{color:#c9a961;text-align:center}
.changed{color:#9fb0c6}
.chip{display:inline-block;padding:1px 7px;border-radius:999px;font-size:10px;white-space:nowrap}
.v-run .chip{background:rgba(79,178,134,.16);color:#6fcaa1;border:1px solid rgba(79,178,134,.4)}
tr.group td{background:#101827;padding:10px 8px;border-top:1px solid rgba(201,169,97,.35);border-bottom:1px solid rgba(201,169,97,.2)}
.gar{font-weight:700;color:#c9a961;font-size:12.5px;margin-inline-end:8px}
.gen{color:#7f8ea6;font-size:10.5px;margin-inline-end:10px}
.gnote{color:#93a1b8;font-size:10.5px}
.foot{margin-top:12px;color:#5d6a80;font-size:10.5px}
</style></head><body><div class="page">
<h1>كل بوت ووكيل: إيه اللي بيعمل دلوقتي، وإيه اللي المفروض، وفي الطابور ولا لأ</h1>
<p class="sub">${from > 1 || to < 999 ? `صفوف ${from}–${to} · ` : ''}قراءة حية ٢٢ ديسمبر ٢٠٢٦ ١٠:٥٠ صباحًا · سجل التشغيل (automation_runs) + حالة البوتات (system_status) + الطابور (work_queue) · مش تقارير، دي استعلامات</p>
<div class="cards">
  <div class="card v-run"><b>${counts.running ?? 0}</b><span>شغال</span></div>
  <div class="card v-fix"><b>${counts.fix ?? 0}</b><span>محتاج إصلاح</span></div>
  <div class="card v-blocked"><b>${counts.blocked ?? 0}</b><span>متوقف على المحطة</span></div>
  <div class="card v-start"><b>${counts.start ?? 0}</b><span>مش متفعل</span></div>
  <div class="card v-merge"><b>${counts.merge ?? 0}</b><span>مدموج</span></div>
  <div class="card v-retired"><b>${(counts.retired ?? 0) + (counts.retire ?? 0)}</b><span>اتقفل</span></div>
</div>
<table>
<colgroup><col class="c1"><col class="c2"><col class="c3"><col class="c4"><col class="c5"><col class="c6"><col class="c7"></colgroup>
<thead><tr><th>#</th><th>البوت / إيه اللي بيعمله</th><th>دلوقتي (من السجل)</th><th>إمتى</th><th>الطابور</th><th>القرار</th><th>اللي اتغير النهاردة</th></tr></thead>
<tbody>${body}</tbody></table>
<p class="foot">الطابور: «بيسحب» يعني البوت بياخد شغله من work_queue · «مجdule» يعني بيفضل مجدول بوقت ثابت ومش بيسحب · السجل: automation_runs آخر 168 ساعة، 500 صف.</p>
</div></body></html>`;

fs.writeFileSync(out, html);
console.log(JSON.stringify({ out, rows: n, counts }, null, 1));
