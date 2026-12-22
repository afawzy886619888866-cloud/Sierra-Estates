#!/usr/bin/env node
/**
 * Which migration numbers are claimed, everywhere they can be claimed.
 *
 * WHY (2026-12-22). The failure-queue migration was renumbered three times in
 * one day — 101, then 104, then 105 — because each of us looked at main, saw a
 * free number, and was wrong: main does not show what is about to land, and two
 * open PRs can claim the same number without either author knowing. A number
 * guessed wrong is a deploy that fails at the moment it matters most.
 *
 *   node scripts/queue/migration-numbers.mjs
 *
 * Prints the highest number on main, every migration claimed by an open PR, and
 * the lowest number free in both places. Exit code 1 when two open PRs claim the
 * same number, so it can run as a check.
 *
 * Uses the public GitHub API; set GITHUB_TOKEN to raise the rate limit.
 */
const REPO = process.env.GITHUB_REPOSITORY || 'afawzy886619888866-cloud/Sierra-Estates';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GITHUB_DISPATCH_TOKEN || '';
const MIGRATION_DIR = 'supabase/migrations/';

const headers = { accept: 'application/vnd.github+json', 'user-agent': 'sierra-migration-numbers' };
if (TOKEN) headers.authorization = `Bearer ${TOKEN}`;

async function api(path) {
    const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, { headers });
    if (!res.ok) throw new Error(`GitHub ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
}

/** "20261222_105_failure_queue.sql" -> { date: "20261222", n: 105 } */
function parse(file) {
    const m = /^(\d{8})_(\d+)_/.exec(file);
    return m ? { date: m[1], n: Number(m[2]) } : null;
}

/** key -> claims, keyed by date and number: this repo numbers per day. */
function add(map, claim) {
    const key = `${claim.date}_${claim.n}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(claim);
}

async function mainNumbers() {
    const files = await api(`/contents/${MIGRATION_DIR}?ref=main`);
    const out = new Map();
    for (const f of files) {
        if (!f.name.endsWith('.sql')) continue;
        const p = parse(f.name);
        if (p) add(out, { ...p, where: 'main', file: f.name });
    }
    return out;
}

async function prNumbers() {
    const out = new Map();
    const prs = await api('/pulls?state=open&per_page=100');
    for (const pr of prs) {
        const files = await api(`/pulls/${pr.number}/files?per_page=100`);
        for (const f of files) {
            // Root migrations only: the app copy is a mirror of the same file.
            if (!f.filename.startsWith(MIGRATION_DIR) || !f.filename.endsWith('.sql')) continue;
            const name = f.filename.slice(MIGRATION_DIR.length);
            const p = parse(name);
            if (p) add(out, { ...p, where: `PR #${pr.number}`, file: name, title: pr.title });
        }
    }
    return out;
}

const onMain = await mainNumbers();
const inPrs = await prNumbers();
const claims = new Map([...onMain, ...inPrs].map(([k, v]) => [k, [...(onMain.get(k) ?? []), ...(inPrs.get(k) ?? [])]]));

// The newest day on main is the lane a new migration goes into.
const newestDate = [...new Set([...onMain.values()].flat().map((c) => c.date))].sort().pop();
const lane = [...claims.entries()]
    .filter(([, v]) => v[0].date === newestDate)
    .sort((a, b) => a[1][0].n - b[1][0].n);

console.log(`lane: ${newestDate} (the newest date on main)`);
const collisions = [];
for (const [, v] of lane) {
    const { n } = v[0];
    const onMainAlready = v.some((c) => c.where === 'main');
    const prs = v.filter((c) => c.where !== 'main');
    const clash = (onMainAlready && prs.length > 0) || prs.length > 1;
    if (clash) collisions.push(n);
    console.log(
        `${String(n).padStart(3)} ${clash ? 'COLLISION' : '         '} ` +
            v.map((c) => `${c.where}:${c.file}`).join('  '),
    );
}

const used = new Set(lane.map(([, v]) => v[0].n));
let next = 1;
for (const n of used) if (n >= next) next = n + 1;
while (used.has(next)) next += 1;
console.log(`next free in this lane: ${next}`);

if (collisions.length > 0) {
    console.error(`collisions in ${newestDate}: ${collisions.join(', ')}`);
    process.exit(1);
}
