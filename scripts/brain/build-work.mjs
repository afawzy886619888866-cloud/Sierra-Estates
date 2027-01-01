#!/usr/bin/env node
/**
 * The work folder — one screen, always generated.
 *
 * WHY THIS EXISTS. He asked for one place that answers "what is stopped, and
 * why" in under a minute. A hand-written answer to that question is wrong
 * within a day: docs/OWNER-TODO.md is the proof — it is still asking him to
 * restore GitHub billing and approve PR #114. So nobody types this folder. It
 * is a projection of public.work_queue, which cannot lie: migration
 * 20261222_098 makes `waiting` impossible without a stop_reason AND a
 * sentence, and `done` impossible without evidence.
 *
 * WHAT IT WRITES (three files, all generated):
 *
 *   brain/work/README.md     the one screen: counts, then four tables
 *   brain/work/work.json     the same rows as data, for the API and the board
 *   brain/work/decisions.md  the questions that are his, and what is already decided
 *
 * SOURCES (four, each carried with its own status and read time):
 *
 *   work_queue            every row, all four states (PostgREST)
 *   automation_runs       the last row per job, so a stopped job is an item
 *   brain/known-defects   one item per defect, hand-appended, never rewritten
 *   brain/decisions.jsonl hand-appended orders; the ones still open are listed
 *
 * THREE RULES, ENFORCED HERE:
 *
 *   1. A ROW WITH NO NEXT ACTION IS NOT A JOB. Every item renders with its
 *      next_action, or with an explicit `no_next_action` and the sentence that
 *      says why it cannot have one. A row that has neither is rendered as
 *      MALFORMED and counted at the top. A NEW one - more than the previous
 *      committed file carried - makes this process exit non-zero, because a
 *      worry is not a job and must not arrive looking like one. Existing debt
 *      is rendered and reported without failing the run: a permanently red job
 *      is noise, and noise is what this folder exists to end.
 *   2. NEVER FAIL SILENTLY INTO A STALE FILE. A source that cannot be read is
 *      rendered as UNREADABLE with its error, the files are still written so
 *      the artefact tells the truth, and the exit code is 1 so the run is red.
 *   3. THE STAMP IS COMPUTED. When this ran, in Cairo time, at which commit.
 *      `--check` compares content and ignores the stamp, so a rebuild that
 *      changed nothing is still a no-op.
 *
 * Usage:  node scripts/brain/build-work.mjs [--check] [--snapshot <file>]
 *           --check              render and compare, write nothing (CI no-op guard)
 *           --snapshot <file>    read the sources from a JSON snapshot instead of
 *                                the network; the same shape this script writes to
 *                                work.json, plus ledger/defects/decisions arrays.
 * Exit:   0 every source read, and no new malformed row appeared
 *         1 a source was unreadable, or the malformed count went up
 */

import { readDecisions } from './decisions.mjs';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OUT_DIR = path.join(ROOT, 'brain', 'work');
const CHECK_ONLY = process.argv.includes('--check');
const SNAP_ARG = process.argv.indexOf('--snapshot');
const SNAPSHOT = SNAP_ARG > -1 ? process.argv[SNAP_ARG + 1] : null;

const NOW = new Date();
const READ_AT = NOW.toISOString().replace(/\.\d{3}Z$/, 'Z');
const CAIRO = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    dateStyle: 'medium',
    timeStyle: 'short',
}).format(NOW);

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

let EXIT = 0;
const SOURCES = [];
const CHANGED = [];

function source(name, ok, detail) {
    SOURCES.push({ name, ok, detail });
    if (!ok) EXIT = 1;
}

/* ─────────────────────────── small helpers ─────────────────────────── */

function readText(rel) {
    const full = path.join(ROOT, rel);
    return existsSync(full) ? readFileSync(full, 'utf8') : null;
}

function readJsonl(rel) {
    const text = readText(rel);
    if (text === null) return { ok: false, rows: [], error: 'file not found' };
    const rows = [];
    const bad = [];
    for (const [i, line] of text.split('\n').entries()) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
            rows.push(JSON.parse(trimmed));
        } catch (e) {
            bad.push(`line ${i + 1}: ${e.message}`);
        }
    }
    if (bad.length) return { ok: false, rows, error: `unparseable: ${bad.slice(0, 3).join('; ')}` };
    return { ok: true, rows, error: null };
}

function commit() {
    try {
        return execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
    } catch {
        return 'unknown';
    }
}

function minutesSince(iso) {
    if (!iso) return null;
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return null;
    return Math.max(0, Math.round((NOW.getTime() - then) / 60000));
}

function age(iso) {
    const m = minutesSince(iso);
    if (m === null) return '—';
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h`;
    return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function cell(value, fallback = '—') {
    const text = (value ?? '').toString().replace(/\s+/g, ' ').trim();
    if (!text) return fallback;
    return text.replace(/\|/g, '\\|');
}

/* ─────────────────────────── the sources ─────────────────────────── */

async function rest(pathAndQuery) {
    if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set');
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
        headers: {
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${SUPABASE_KEY}`,
            Accept: 'application/json',
        },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
}

async function load() {
    if (SNAPSHOT) {
        const raw = JSON.parse(readFileSync(path.resolve(SNAPSHOT), 'utf8'));
        source('work_queue', true, `snapshot ${path.basename(SNAPSHOT)}`);
        source('automation_runs', true, `snapshot ${path.basename(SNAPSHOT)}`);
        return {
            queue: raw.queue || [],
            ledger: raw.ledger || [],
            defects: raw.defects || [],
            decisions: raw.decisions || [],
        };
    }

    let queue = [];
    try {
        queue = await rest('work_queue?select=*&order=updated_at.desc&limit=2000');
        source('work_queue', true, `${queue.length} rows`);
    } catch (e) {
        source('work_queue', false, e.message);
    }

    let ledger = [];
    try {
        const rows = await rest('automation_runs?select=job,status,started_at,error&order=started_at.desc&limit=1500');
        const seen = new Set();
        for (const row of rows) {
            if (seen.has(row.job)) continue;
            seen.add(row.job);
            ledger.push(row);
        }
        source('automation_runs', true, `${ledger.length} jobs, window back to ${rows.length ? rows[rows.length - 1].started_at : '—'}`);
    } catch (e) {
        source('automation_runs', false, e.message);
    }

    const defectsFile = readJsonl('brain/known-defects.jsonl');
    source('brain/known-defects.jsonl', defectsFile.ok, defectsFile.error || `${defectsFile.rows.length} lines`);

    // One file per decision since 2026-12-24: the shared append-only file
    // conflicted on every second pull request (GitHub does not run the union
    // merge driver). The rows are identical; only the storage moved.
    const decisionsFile = readDecisions(process.cwd());
    source('brain/decisions', decisionsFile.ok, decisionsFile.error || `${decisionsFile.rows.length} decisions in ${decisionsFile.files.length} file(s)`);

    return { queue, ledger, defects: defectsFile.rows, decisions: decisionsFile.rows };
}

/* ─────────────────────────── classification ─────────────────────────── */

const OPEN_STATES = new Set(['queued', 'claimed', 'waiting']);

/**
 * Every reason the queue's own contract allows a row to be stopped for.
 *
 * THE LIST IS THE APP'S, NOT THIS FILE'S (2027-01-01). It mirrors
 * WAITING_REASONS in apps/sierra-estates-realty/lib/server/work-queue.ts. This
 * classifier knew two of them (no_next_action, needs_ahmed_decision) and called
 * the other six malformed, so seven rows that each carried a full sentence
 * explaining what they were waiting for were reported as "no next action and no
 * reason" - including the one this page was built to show, a job blocked on the
 * WhatsApp station. The page's own rule is "a row is a job when it carries a
 * next action OR SAYS WHY IT CANNOT", and a stop_reason with a note is exactly
 * that. A row with no reason at all is still malformed; nothing here is more
 * permissive about that.
 */
const QUEUE_WAITING_REASONS = new Set([
    'needs_ahmed_decision',
    'needs_a_person',
    'blocked_station',
    'blocked_third_party',
    'no_next_action',
    'worker_died',
    'standing_job',
    'recovery_unverified',
]);

/** A row is a job only when it carries a next action or says why it cannot. */
function nextActionOf(item) {
    const action = (item.next_action || '').trim();
    if (action) return { ok: true, text: action };
    if (item.status === 'done') return { ok: true, text: 'closed' };
    const reason = (item.stop_reason || '').trim();
    const note = (item.stop_note || '').trim();
    if (item.status === 'waiting' && QUEUE_WAITING_REASONS.has(reason) && note) {
        if (reason === 'needs_ahmed_decision') return { ok: true, text: `his decision — ${note}` };
        if (reason === 'no_next_action') return { ok: true, text: `none — ${note}` };
        return { ok: true, text: `stopped — ${note}` };
    }
    return { ok: false, text: 'MALFORMED — no next action and no reason' };
}

function group(queue) {
    const onHim = [];
    const blocked = [];
    const idle = [];
    const finished = [];
    const malformed = [];

    for (const item of queue) {
        const action = nextActionOf(item);
        const row = { ...item, nextAction: action.text };
        if (!action.ok) {
            malformed.push(row);
            continue;
        }
        if (item.status === 'done') {
            if ((minutesSince(item.closed_at || item.updated_at) ?? 99999) <= 1440) finished.push(row);
            continue;
        }
        if (!OPEN_STATES.has(item.status)) continue;
        if (item.stop_reason === 'needs_ahmed_decision') onHim.push(row);
        else if (item.stop_reason === 'blocked_station' || item.stop_reason === 'blocked_third_party' || item.stop_reason === 'worker_died') blocked.push(row);
        // ANY OTHER REASON IS STILL A STOP (2027-01-01). A row stopped as
        // standing_job or recovery_unverified used to match none of these
        // branches and quietly leave the page: not malformed, not blocked, not
        // anywhere. It is stopped and it says why, so it belongs in blocked
        // with its sentence rather than nowhere.
        else if (item.status === 'waiting' && item.stop_reason) blocked.push(row);
        else if (item.status === 'queued' && (minutesSince(item.created_at) ?? 0) > 60) idle.push(row);
    }

    const oldestFirst = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''));
    return {
        onHim: onHim.sort(oldestFirst),
        blocked: blocked.sort(oldestFirst),
        idle: idle.sort(oldestFirst),
        finished: finished.sort((a, b) => String(b.closed_at || '').localeCompare(String(a.closed_at || ''))),
        malformed,
    };
}

/**
 * A phone number never leaves this file (2026-12-24).
 *
 * The queue rows are real work about real people, and some of them name a phone
 * number: "find every old line in the site tree and replace it" is a task, and
 * the digits in it are somebody's line. This file is committed to a public
 * repository, so a row rendered as-is publishes it. r19 caught exactly that on
 * the first CI rebuild - the dead line and the current one both - which is the
 * guard doing its job one step later than the renderer should have. It caught
 * this comment too, which is the same mistake in the same file: do not write a
 * real number here either.
 *
 * Every rendered string goes through here: markdown and JSON alike. A number is
 * masked rather than dropped, because the row still has to make sense to whoever
 * works it; they can open the queue row for the digits.
 */
const PHONE = /(?:\+?20[\s-]?)?0?1[0125][\s-]?\d{4}[\s-]?\d{4}/g;

function redactPhones(value) {
    if (typeof value === 'string') return value.replace(PHONE, '[number hidden]');
    if (Array.isArray(value)) return value.map(redactPhones);
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = redactPhones(v);
        return out;
    }
    return value;
}

function table(rows, columns, unreadable = null) {
    // AN UNREADABLE SOURCE IS NOT AN EMPTY ONE (2026-12-24). This page exists to
    // answer "what is stopped and why", and its worst possible answer is a calm
    // "_Nothing here._" printed over a table nobody could read. That is the same
    // failure as a brain section rendering "Nothing recorded." while its parser
    // matched none of nineteen records, one level down: the page says fine, and
    // the thing is not fine. So a source that could not be read says so in the
    // table it owns, and the header says the counts are unknown rather than 0.
    if (unreadable) {
        return `**UNREADABLE - not zero.** ${unreadable} This table cannot be read as "nothing is here": the source it counts could not be read at this build, so the number above is unknown, not 0.\n`;
    }
    if (!rows.length) return '_Nothing here._\n';
    const head = `| ${columns.map((c) => c.label).join(' | ')} |`;
    const rule = `|${columns.map(() => '---').join('|')}|`;
    const body = rows.map((row) => `| ${columns.map((c) => cell(c.value(row))).join(' | ')} |`).join('\n');
    return `${head}\n${rule}\n${body}\n`;
}

/* ─────────────────────────── rendering ─────────────────────────── */

function renderReadme({ groups, ledger, defects, sources, malformedCount }) {
    const lines = [];
    lines.push('# What is stopped, and why');
    lines.push('');
    lines.push(`> Generated ${CAIRO} Cairo · commit \`${commit()}\` · read ${READ_AT}.`);
    lines.push('> Nobody types this file. `scripts/brain/build-work.mjs` projects it from `public.work_queue`,');
    lines.push('> the run ledger, the defect list and the decisions log. Edit the queue, not this page.');
    lines.push('');

    const waitingOnHim = groups.onHim.length;
    const blockedOnSystem = groups.blocked.length;
    const idleCount = groups.idle.length;
    const doneToday = groups.finished.length;

    // Which of the four sources failed, if any. A zero count is only a fact when
    // the table behind it was read.
    const down = (name) => {
        const found = sources.find((s) => s.name === name);
        return found && !found.ok ? `${found.detail}.` : null;
    };
    const queueDown = down('work_queue');
    const runsDown = down('automation_runs');
    const defectsDown = down('brain/known-defects.jsonl');

    if (queueDown) {
        lines.push(
            `**UNKNOWN - the queue could not be read at this build.** ${queueDown} The four counts are unknown, not 0, and the four tables below say so instead of showing an empty list.`,
        );
    } else {
        lines.push(`**${waitingOnHim} waiting on him · ${blockedOnSystem} blocked on a system · ${idleCount} queued with nobody on them · ${doneToday} finished in the last 24h**`);
    }
    if (malformedCount) lines.push(`\n**${malformedCount} row(s) carry no next action and no reason — they are a worry, not a job. Fix or close them.**`);
    lines.push('');

    lines.push('## 1. Waiting on you');
    lines.push('');
    lines.push('Each row carries the question. Nothing here moves without his word.');
    lines.push('');
    lines.push(table(groups.onHim, [
        { label: 'What', value: (r) => r.title },
        { label: 'Question', value: (r) => r.stop_note },
        { label: 'Lane', value: (r) => r.lane },
        { label: 'Waiting', value: (r) => age(r.created_at) },
        { label: 'Next action', value: (r) => r.nextAction },
    ], queueDown));

    lines.push('## 2. Blocked on a system');
    lines.push('');
    lines.push('A system we run is down, or a third party is holding it. The row names which.');
    lines.push('');
    lines.push(table(groups.blocked, [
        { label: 'What', value: (r) => r.title },
        { label: 'Stopped because', value: (r) => r.stop_note },
        { label: 'Waiting on', value: (r) => r.waiting_on },
        { label: 'Lane', value: (r) => r.lane },
        { label: 'Waiting', value: (r) => age(r.created_at) },
        { label: 'Next action', value: (r) => r.nextAction },
    ], queueDown));

    lines.push('## 3. In the queue with nobody on it');
    lines.push('');
    lines.push('Queued for more than an hour. Any bot may pull these.');
    lines.push('');
    lines.push(table(groups.idle, [
        { label: 'What', value: (r) => r.title },
        { label: 'Lane', value: (r) => r.lane },
        { label: 'Waiting', value: (r) => age(r.created_at) },
        { label: 'Next action', value: (r) => r.nextAction },
    ], queueDown));

    lines.push('## 4. Finished in the last 24h');
    lines.push('');
    lines.push('Closed with evidence another person can open.');
    lines.push('');
    lines.push(table(groups.finished, [
        { label: 'What', value: (r) => r.title },
        { label: 'Lane', value: (r) => r.lane },
        { label: 'Closed', value: (r) => age(r.closed_at || r.updated_at) },
        { label: 'Evidence', value: (r) => r.evidence },
    ], queueDown));

    if (malformedCount) {
        lines.push('## Malformed rows');
        lines.push('');
        lines.push(table(groups.malformed, [
            { label: 'What', value: (r) => r.title },
            { label: 'State', value: (r) => r.status },
            { label: 'Why it is malformed', value: () => 'no next_action and no stop_reason/stop_note' },
        ]));
    }

    lines.push('## The clock behind this page');
    lines.push('');
    lines.push('The last run of every job the system knows about. A job that stopped appears here even when it');
    lines.push('never wrote a queue row, because a stopped job is the most common thing he has to be told.');
    lines.push('');
    lines.push(table(ledger, [
        { label: 'Job', value: (r) => r.job },
        { label: 'Last run', value: (r) => age(r.started_at) + ' ago' },
        { label: 'Status', value: (r) => r.status },
        { label: 'Error', value: (r) => r.error },
    ], runsDown));

    lines.push('## Known defects');
    lines.push('');
    lines.push('Hand-appended to `brain/known-defects.jsonl`. Each carries the fix it needs.');
    lines.push('');
    lines.push(table(defects, [
        { label: 'Defect', value: (r) => r.defect },
        { label: 'Where', value: (r) => r.where },
        { label: 'Impact', value: (r) => r.impact },
        { label: 'Proposed fix', value: (r) => r.proposed_fix },
    ], defectsDown));

    lines.push('## Sources');
    lines.push('');
    lines.push('| Source | Read | Detail |');
    lines.push('|---|---|---|');
    for (const s of sources) lines.push(`| ${s.name} | ${s.ok ? 'ok' : '**UNREADABLE**'} | ${cell(s.detail)} |`);
    lines.push('');
    return lines.join('\n');
}

function renderDecisions({ queue, decisions }) {
    const open = queue.filter((r) => r.stop_reason === 'needs_ahmed_decision' && r.status !== 'done');
    const lines = [];
    lines.push('# Decisions');
    lines.push('');
    lines.push(`> Generated ${CAIRO} Cairo · commit \`${commit()}\`. The open questions come from the queue;`);
    lines.push('> the log below is what he has already decided, so nobody asks him twice.');
    lines.push('');

    lines.push('## Open — his word is what unblocks these');
    lines.push('');
    if (!open.length) lines.push('_Nothing is waiting on a decision._');
    else {
        for (const item of open) {
            lines.push(`### ${item.title}`);
            lines.push('');
            lines.push(`- **The question:** ${item.stop_note || 'no question written on the row — write one before asking him'}`);
            lines.push(`- **Lane:** ${item.lane} · **waiting:** ${age(item.created_at)} · **source:** ${item.source} ${item.source_ref || ''}`);
            lines.push(`- **Next action after his answer:** ${item.next_action || 'none written'}`);
            lines.push('');
        }
    }

    const marked = decisions.filter((d) => d && (d.status === 'open'));
    if (marked.length) {
        lines.push('## Open, from the decisions log');
        lines.push('');
        for (const d of marked) lines.push(`- **${d.at || '—'}** — ${d.order || ''}${d.area ? ` _(${d.area})_` : ''}`);
        lines.push('');
    }

    lines.push('## Already decided — do not ask again');
    lines.push('');
    const recent = decisions.filter((d) => d && d.order).slice(-15).reverse();
    if (!recent.length) lines.push('_No decisions recorded yet._');
    else {
        lines.push('| When | Decision | Area | Why |');
        lines.push('|---|---|---|---|');
        for (const d of recent) lines.push(`| ${cell(d.at)} | ${cell(d.order)} | ${cell(d.area)} | ${cell(d.why)} |`);
    }
    lines.push('');
    return lines.join('\n');
}

function renderJson({ groups, ledger, defects, sources }) {
    return JSON.stringify({
        generated_at: READ_AT,
        generated_at_cairo: CAIRO,
        commit: commit(),
        counts: {
            waiting_on_him: groups.onHim.length,
            blocked_on_system: groups.blocked.length,
            queued_unclaimed: groups.idle.length,
            finished_24h: groups.finished.length,
            malformed: groups.malformed.length,
        },
        sources,
        items: {
            waiting_on_him: groups.onHim,
            blocked: groups.blocked,
            queued: groups.idle,
            finished: groups.finished,
            malformed: groups.malformed,
        },
        ledger,
        defects,
    }, null, 2) + '\n';
}

/* ─────────────────────────── main ─────────────────────────── */

async function main() {
    const { queue, ledger, defects, decisions } = await load();
    const groups = group(queue);
    // Read the previous count BEFORE the new file overwrites it: this compares
    // today's debt with the debt already committed.
    //
    // A FIRST RUN IS A BASELINE, NOT A REGRESSION (2026-12-24). With no
    // committed work.json there is nothing to compare against, so every
    // malformed row is treated as existing debt: rendered, counted at the top
    // of the page, exit 0. Only from the second run can a row be "newly"
    // malformed, and only then does it fail the run. Main already carries a red
    // CI step that switches off the rule guards; a second red we manufactured
    // on purpose would make a real break indistinguishable from a Tuesday.
    let previousMalformed = 0;
    let baseline = false;
    try {
        const prev = JSON.parse(readFileSync(path.join(OUT_DIR, 'work.json'), 'utf8'));
        previousMalformed = Number(prev?.counts?.malformed ?? 0);
    } catch {
        baseline = true;
    }

    // Every string in every artefact goes through the redaction: a queue row
    // can name a phone number, and this folder is published.
    const files = {
        'README.md': redactPhones(renderReadme({ groups, ledger, defects, sources: SOURCES, malformedCount: groups.malformed.length })),
        'work.json': redactPhones(renderJson({ groups, ledger, defects, sources: SOURCES })),
        'decisions.md': redactPhones(renderDecisions({ queue, decisions })),
    };

    if (CHECK_ONLY) {
        // Informational only: the workflow's no-op guard is `git status`, not
        // this comparison, so a difference here must not fail a run.
        for (const [name, content] of Object.entries(files)) {
            const full = path.join(OUT_DIR, name);
            const current = existsSync(full) ? readFileSync(full, 'utf8') : '';
            const strip = (text) => text.replace(/^> Generated .*$/gm, '').replace(/^ {2}"generated_at.*$/gm, '');
            if (strip(current) !== strip(content)) {
                console.log(`would change: brain/work/${name}`);
                CHANGED.push(name);
            }
        }
    } else {
        mkdirSync(OUT_DIR, { recursive: true });
        for (const [name, content] of Object.entries(files)) writeFileSync(path.join(OUT_DIR, name), content);
    }

    for (const s of SOURCES) if (!s.ok) console.error(`UNREADABLE ${s.name}: ${s.detail}`);

    // A malformed row fails the run only when it is NEW (2026-12-24). Existing
    // debt must not red the scheduled rebuild forever - a permanently red job is
    // noise he learns to ignore, which is the failure this whole folder is
    // against. So: compare with the previous committed count. More than before
    // is a regression and fails; the same or fewer is reported and the file is
    // still written, so the debt stays visible without crying wolf.
    if (baseline && groups.malformed.length) {
        console.error(`${groups.malformed.length} malformed row(s) on the first run: rendered and counted as existing debt, not failing the run`);
    } else if (groups.malformed.length > previousMalformed) {
        console.error(`${groups.malformed.length} malformed row(s), up from ${previousMalformed}: a row with no next_action and no stop_reason is not a job`);
        EXIT = 1;
    } else if (groups.malformed.length) {
        console.error(`${groups.malformed.length} malformed row(s), unchanged: rendered in the file, not failing the run`);
    }
    // The console line is what a person reads in the CI log, so it says
    // "unknown" rather than four zeroes when the table behind them was not read.
    const blind = SOURCES.filter((s) => !s.ok).map((s) => s.name);
    if (blind.length) {
        console.log(`brain/work: counts unknown - ${blind.join(', ')} could not be read at this build`);
    } else {
        console.log(`brain/work: ${groups.onHim.length} on him, ${groups.blocked.length} blocked, ${groups.idle.length} queued, ${groups.finished.length} done in 24h`);
    }
    process.exit(EXIT);
}

main().catch((e) => {
    console.error(`build-work failed: ${e.stack || e.message}`);
    process.exit(1);
});
