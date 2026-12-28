#!/usr/bin/env node
/**
 * Push the brain's hand-written lists into the queue.
 *
 * WHY THIS IS NOT IN THE WORKER (2026-12-24). brain/known-defects.jsonl and
 * brain/decisions.jsonl are files in the repository. A Cloudflare Worker has no
 * filesystem and no copy of the repo, so it cannot read them; the build job in
 * GitHub can. So the two file-backed adapters run here, next to the build that
 * already reads those files, and push into the same queue through the same door
 * a bot uses: POST /api/queue with action=ingest.
 *
 * WHAT IT PUSHES
 *   known-defects  one item per line, next action = the proposed fix on the line
 *   decisions      only lines marked `"status": "open"` AND carrying a `question`;
 *                  an open decision with no question is not pushed, because a row
 *                  that asks him nothing is a worry, not a job
 *
 * WHAT IT DOES NOT DO. It does not invent a question, a fix or a lane. A line
 * that has no next action is pushed with stop_reason no_next_action and the
 * sentence that says so, which is what decide() already does with it.
 *
 * EXIT CODES. 0 when the lists are empty, when CRON_SECRET is not configured
 * (nothing to push to, and that is a configuration fact, not a failure), or when
 * the endpoint accepted the batch. 1 when the endpoint answered with an error:
 * that means the queue did not receive work that exists, which is a real break.
 *
 * Usage: node scripts/brain/push-work-items.mjs [--dry]
 */

import { readDecisions } from './decisions.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const DRY = process.argv.includes('--dry');
const SITE = process.env.SITE_URL || 'https://sierra-estates.net';
const SECRET = process.env.CRON_SECRET || '';

function readJsonl(rel) {
    const full = path.join(ROOT, rel);
    if (!existsSync(full)) return [];
    const rows = [];
    for (const line of readFileSync(full, 'utf8').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
            rows.push(JSON.parse(trimmed));
        } catch {
            // A malformed line is reported by build-work.mjs, which fails on it.
            // Here it is skipped rather than pushed as half an item.
        }
    }
    return rows;
}

function ref(...parts) {
    return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}

function defectItems() {
    return readJsonl('brain/known-defects.jsonl').map((d) => ({
        source: 'brain/known-defects',
        sourceRef: ref(d.defect || '', d.where || ''),
        title: (d.defect || 'a defect with no title').slice(0, 400),
        detail: [d.where ? `Where: ${d.where}` : '', d.impact ? `Impact: ${d.impact}` : ''].filter(Boolean).join('\n') || null,
        lane: 'automation',
        nextAction: (d.proposed_fix || '').trim() || null,
        stopReason: (d.proposed_fix || '').trim() ? null : 'no_next_action',
        stopNote: (d.proposed_fix || '').trim() ? null : 'The defect is recorded but nobody has written the fix yet. Split it or write one step.',
    }));
}

function decisionItems() {
    // One file per decision since 2026-12-24 (scripts/brain/decisions.mjs).
    return readDecisions(ROOT).rows
        .filter((d) => d && d.status === 'open' && typeof d.question === 'string' && d.question.trim())
        .map((d) => ({
            source: 'brain/decisions',
            sourceRef: ref(String(d.at || ''), String(d.order || '')),
            title: String(d.order || 'a decision with no title').slice(0, 400),
            detail: d.why ? `Why it matters: ${d.why}` : null,
            lane: 'automation',
            nextAction: null,
            stopReason: 'needs_ahmed_decision',
            stopNote: d.question.trim(),
            waitingOn: 'ahmed',
        }));
}

const MANAGED_SOURCES = ['brain/known-defects', 'brain/decisions'];

async function push(items) {
    if (DRY) {
        console.log(JSON.stringify({ items, sources: MANAGED_SOURCES }, null, 2));
        return 0;
    }
    const res = await fetch(`${SITE}/api/queue`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ingest', items, sources: MANAGED_SOURCES, pruneMissing: true }),
    });
    const text = (await res.text()).slice(0, 400);
    if (!res.ok) {
        console.error(`push failed: HTTP ${res.status} ${text}`);
        return 1;
    }
    console.log(`pushed ${items.length} item(s): ${text}`);
    return 0;
}

const items = [...defectItems(), ...decisionItems()];
if (!SECRET && !DRY) {
    console.log(`CRON_SECRET is not configured, so ${items.length} item(s) stay unqueued. Add the secret to push them.`);
    process.exit(0);
}
process.exit(await push(items));
