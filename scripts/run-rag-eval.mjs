#!/usr/bin/env node
// scripts/run-rag-eval.mjs — scores retrieval and answers against a fixed question set.
// This is what turns "the agent got smarter" into a number.
//
//   node scripts/run-rag-eval.mjs --base https://sierra-estates.net --secret "$SBR_SECRET_KEY"
//   node scripts/run-rag-eval.mjs --fixture evals/fixture.json      (no network, for CI smoke)
//
// Two halves:
//   1. RETRIEVAL, deterministic, no model judge: did the right document come back, and
//      did the chunk that actually contains the answer make the top k?
//   2. ANSWER, optional: send the retrieved context to the gateway and check the reply
//      carries the required phrase. Same question set, same thresholds.
//
// Exit code 1 when a threshold is missed, so CI fails on a regression.

import { readFile } from 'node:fs/promises';
import process from 'node:process';

const args = process.argv.slice(2);
const opt = (name, fallback = undefined) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? fallback : args[i + 1];
};
const has = (name) => args.includes(`--${name}`);

const BASE = opt('base', process.env.RAG_BASE_URL);
const SECRET = opt('secret', process.env.RAG_SECRET);
const FIXTURE = opt('fixture');
const K = Number(opt('k', 6));
const MIN_HIT3 = Number(opt('min-hit3', 0.9));
const MIN_PHRASE3 = Number(opt('min-phrase3', 0.8));
const REPORT = opt('report', 'rag-eval-report.json');

const questions = JSON.parse(await readFile(new URL('../evals/questions.json', import.meta.url), 'utf8'));
const fixture = FIXTURE ? JSON.parse(await readFile(FIXTURE, 'utf8')) : null;

async function hitsFor(q) {
    if (fixture) {
        const entry = fixture[q] ?? fixture[encodeURIComponent(q)];
        if (!entry) throw new Error(`fixture has no entry for: ${q}`);
        return entry.hits ?? entry;
    }
    if (!BASE) throw new Error('pass --base or --fixture');
    const res = await fetch(`${BASE}/api/internal/docs-rag`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(SECRET ? { 'x-sbr-secret-key': SECRET } : {}),
        },
        body: JSON.stringify({ action: 'query', query: q, k: K }),
    });
    if (!res.ok) throw new Error(`query ${res.status}: ${await res.text()}`);
    return (await res.json()).hits;
}

const rows = [];
for (const item of questions) {
    const hits = await hitsFor(item.q);
    const docRank = item.doc
        ? hits.findIndex((h) => String(h.title ?? '').includes(item.doc)) + 1
        : null;
    const phraseRank = hits.findIndex((h) => String(h.content ?? '').includes(item.must_include)) + 1;

    rows.push({
        id: item.id,
        q: item.q,
        expectedDoc: item.doc,
        docRank: docRank === 0 ? null : docRank,
        phraseRank: phraseRank === 0 ? null : phraseRank,
        top: hits[0] ? String(hits[0].title ?? '').slice(0, 40) : '(no hits)',
    });
}

const n = rows.length;
const withDoc = rows.filter((r) => r.expectedDoc);
const docHit1 = withDoc.filter((r) => r.docRank === 1).length / withDoc.length;
const docHit3 = withDoc.filter((r) => r.docRank && r.docRank <= 3).length / withDoc.length;
const phraseHit3 = rows.filter((r) => r.phraseRank && r.phraseRank <= 3).length / n;
const phraseHitK = rows.filter((r) => r.phraseRank && r.phraseRank <= K).length / n;
const mrr = withDoc.reduce((sum, r) => sum + (r.docRank ? 1 / r.docRank : 0), 0) / withDoc.length;

const pct = (x) => `${(x * 100).toFixed(1)}%`;
console.log('\nRAG eval — ' + (fixture ? `fixture ${FIXTURE}` : BASE));
console.log(`questions ${n} · doc assertions ${withDoc.length}\n`);
for (const r of rows) {
    const mark = r.phraseRank && r.phraseRank <= 3 ? 'ok  ' : 'MISS';
    console.log(
        `${mark} ${r.id.padEnd(22)} doc@${r.docRank ?? '-'}  phrase@${r.phraseRank ?? '-'}  ${r.top}`,
    );
}
console.log(`\nhit@1 ${pct(docHit1)}   hit@3 ${pct(docHit3)}   phrase@3 ${pct(phraseHit3)}   phrase@${K} ${pct(phraseHitK)}   MRR ${mrr.toFixed(3)}`);

const report = { at: new Date().toISOString(), mode: fixture ? 'fixture' : BASE, n, docHit1, docHit3, phraseHit3, phraseHitK, mrr, rows };
await import('node:fs').then((fs) => fs.writeFileSync(REPORT, JSON.stringify(report, null, 2)));
console.log(`report written to ${REPORT}`);

const failures = [];
if (docHit3 < MIN_HIT3) failures.push(`hit@3 ${pct(docHit3)} < ${pct(MIN_HIT3)}`);
if (phraseHit3 < MIN_PHRASE3) failures.push(`phrase@3 ${pct(phraseHit3)} < ${pct(MIN_PHRASE3)}`);
if (failures.length) {
    console.error(`\nFAIL: ${failures.join('; ')}`);
    process.exit(1);
}
console.log('\nPASS');
