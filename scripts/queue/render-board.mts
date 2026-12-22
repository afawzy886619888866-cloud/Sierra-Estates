/**
 * Render the queue board as a still image.
 *
 * Why: he said at 02:02 on 22 December that anything about a table or a queue
 * comes to him as a screenshot, not prose. So the board has to be reviewable
 * before it is deployed, and reviewable again whenever someone asks what the
 * queue looks like.
 *
 * It uses the real classifier (lib/server/work-queue.ts `decide`) on the real
 * seed file, and the real stylesheet (app/admin/queue/queue.css), so the image
 * cannot drift from what the page will show.
 *
 *   npx tsx scripts/queue/render-board.mts --out /tmp/board.html [--working 2]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide, type StopReason } from '../../apps/sierra-estates-realty/lib/server/work-queue.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SEED = path.join(HERE, 'seed-20261222-instinct-todos.json');
const CSS = path.join(ROOT, 'apps/sierra-estates-realty/app/admin/queue/queue.css');

interface SeedItem {
  r: string;
  t: string;
  l: string;
  o?: 'user' | 'world' | 'agent';
  n?: string;
  s?: StopReason;
  w?: string;
  note?: string;
  since?: string;
}

const args = process.argv.slice(2);
const argOf = (name: string, fallback: string): string => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const OUT = argOf('--out', '/tmp/board.html');
const WORKING = Number(argOf('--working', '0'));

const seed = JSON.parse(fs.readFileSync(SEED, 'utf8')) as {
  items: SeedItem[];
  as_of: string;
  read_at: string;
};
const asOf = new Date(seed.as_of);

type Row = SeedItem & { status: string; reason: StopReason | null; note: string | null; waitingOn: string | null; next: string | null };

const rows: Row[] = seed.items.map((item) => {
  const d = decide({
    source: 'instinct_todo',
    sourceRef: item.r,
    title: item.t,
    lane: item.l,
    owner: item.o ?? 'agent',
    nextAction: item.n ?? null,
    stopReason: item.s ?? null,
    stopNote: item.note ?? null,
    waitingOn: item.w ?? null,
  });
  return { ...item, status: d.status, reason: d.stopReason, note: d.stopNote, waitingOn: d.waitingOn, next: d.nextAction };
});

// Two rows can be shown as held, to show what the working lane looks like once
// bots are pulling. They are the first two eligible rows and nobody is really
// holding them; the footer says so.
const workingRows = rows.filter((r) => r.status === 'queued').slice(0, WORKING);
const workingIds = new Set(workingRows.map((r) => r.r));

const ready = rows.filter((r) => r.status === 'queued' && !workingIds.has(r.r));
const waitingAhmed = rows.filter((r) => r.status === 'waiting' && (r.reason === 'needs_ahmed_decision' || r.reason === 'worker_died'));
const waitingOutside = rows.filter(
  (r) => r.status === 'waiting' && (r.reason === 'blocked_station' || r.reason === 'blocked_third_party' || r.reason === 'no_next_action'),
);
const standing = rows.filter((r) => r.reason === 'standing_job');
const finished = rows.filter((r) => r.status === 'done');

const counts = {
  working: workingRows.length,
  ready: ready.length,
  waiting_on_ahmed: waitingAhmed.length,
  waiting_on_outside: waitingOutside.length + standing.length,
  finished: finished.length,
  blockedStation: rows.filter((r) => r.reason === 'blocked_station').length,
  notActionable: rows.filter((r) => r.reason === 'no_next_action').length,
  runsOnItsOwn: standing.length,
  total: rows.length,
};

const age = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const ms = asOf.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `${days} يوم`;
  return `${Math.max(1, Math.floor(ms / 3_600_000))} ساعة`;
};

const esc = (s: string | null | undefined): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const row = (r: Row, kind: 'ask' | 'next' | 'worker' | 'done'): string => {
  const note =
    kind === 'ask'
      ? `<div class="q-note q-note-ask" dir="auto">${esc(r.note)}</div>`
      : kind === 'worker'
        ? `<div class="q-note" dir="auto">${esc('main · queue-builder · من 3 ساعة')}${r.next ? `<span class="q-next">${esc(r.next)}</span>` : ''}</div>`
        : kind === 'done'
          ? `<div class="q-note q-note-done">${esc('')}</div>`
          : `<div class="q-note" dir="auto">${esc(r.note ?? r.next)}${r.waitingOn ? `<span class="q-waiting">مستني ${esc(r.waitingOn)}</span>` : ''}</div>`;
  return `<li class="q-row">
    <div class="q-row-main"><span class="q-chip q-lane-${esc(r.l)}">${esc(r.l)}</span><span class="q-title" dir="auto">${esc(r.t)}</span></div>
    ${note}
    <span class="q-age">${age(r.since)}</span>
  </li>`;
};

const card = (n: number, label: string, hint: string, tone: string): string =>
  `<div class="q-card q-${tone}"><div class="q-card-count">${n}</div><div class="q-card-label">${label}</div><div class="q-card-hint">${hint}</div></div>`;

const stalled =
  counts.working === 0 && counts.ready > 0
    ? `<div class="q-stalled">مفيش بوت شايل أي حاجة دلوقتي، و${counts.ready} حاجة جاهزة مستنية مين يسحبها. المشكلة مش في الطابور، المشكلة في السحب.</div>`
    : '';

const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<style>${fs.readFileSync(CSS, 'utf8')}
body{margin:0;background:#0b1220;}
.q-page{padding:26px 28px 30px;}
</style></head><body>
<div class="q-page">
  <header class="q-head">
    <div>
      <h1>طابور الشغل</h1>
      <p class="q-sub">طابور واحد البوتات بتسحب منه. كل حاجة واقفة مكتوب عليها ليه واقفة.</p>
    </div>
    <div class="q-head-right"><button class="q-lang">EN</button><button class="q-refresh">تحديث</button></div>
  </header>
  <section class="q-cards">
    ${card(counts.working, 'بيتشتغل دلوقتي', 'متحجزة دلوقتي', 'blue')}
    ${card(counts.ready, 'جاهز لبوت', 'أي بوت يسحبها', 'green')}
    ${card(counts.waiting_on_ahmed, 'مستني منك', 'مستنية كلمتك', 'amber')}
    ${card(counts.waiting_on_outside, 'مستني حاجة تانية', 'محطة أو طرف خارجي', 'grey')}
    ${card(counts.finished, 'خلص النهاردة', 'خلصت بإثبات', 'teal')}
  </section>
  ${stalled}
  <section class="q-grid">
    <div class="q-panel q-panel-ask"><h2>مستني منك <span>${counts.waiting_on_ahmed}</span></h2>
      <ul class="q-list">${waitingAhmed.map((r) => row(r, 'ask')).join('')}</ul></div>
    <div class="q-panel"><h2>بيتشتغل دلوقتي <span>${counts.working}</span></h2>
      ${workingRows.length ? `<ul class="q-list">${workingRows.map((r) => row(r, 'worker')).join('')}</ul>` : '<div class="q-empty">مفيش بوت شايل حاجة دلوقتي.</div>'}</div>
    <div class="q-panel"><h2>جاهز لبوت <span>${counts.ready}</span></h2>
      <ul class="q-list">${ready.slice(0, 14).map((r) => row(r, 'next')).join('')}</ul>
      ${ready.length > 14 ? `<div class="q-empty">+ ${ready.length - 14} حاجة كمان في نفس اللين</div>` : ''}</div>
    <div class="q-panel"><h2>مستني حاجة تانية <span>${counts.waiting_on_outside}</span></h2>
      <div class="q-mini">المحطة واقعة: ${counts.blockedStation} · مش جاهزة: ${counts.notActionable} · شغالة لوحدها: ${counts.runsOnItsOwn}</div>
      <ul class="q-list">${waitingOutside.map((r) => row(r, 'next')).join('')}</ul></div>
  </section>
  <footer class="q-foot">آخر قراءة ٢٢ ديسمبر ٢٠٢٦، ٢:٣١ صباحًا · إجمالي الطابور ${counts.total}${
    WORKING ? ' · الصفّين اللي فوق في «بيتشتغل دلوقتي» متحجوزين للعرض بس، مفيش بوت شايلهم فعلاً' : ''
  }</footer>
</div></body></html>`;

fs.writeFileSync(OUT, html);
console.log(
  JSON.stringify({ out: OUT, counts, working: workingRows.map((r) => r.t), ready_sample: ready.slice(0, 3).map((r) => r.t) }, null, 1),
);
