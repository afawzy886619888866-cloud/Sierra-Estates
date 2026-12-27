#!/usr/bin/env node
/**
 * R16 — the research sweep, on a laptop.
 *
 *   node --experimental-strip-types scripts/research-sweep-preview.mjs \
 *     [--targets owner-units,competitors] [--max-findings 10] [--max-fetches 6] \
 *     [--max-calls 2] [--json] [--out /tmp/research.json] [--seen /tmp/research-seen.json]
 *
 * A run owns owner units plus one other rung and spends at most four fetches and
 * two model calls — the same bound the deployed job obeys, because five pages and
 * three calls is what the Worker answered 503 to on 2026-12-22. --max-calls
 * raises it when you are deliberately running the whole ladder on a laptop.
 *
 * Runs the SAME sweep the cron route runs (lib/server/research/{sweep,gates,
 * targets}.ts): the same ladder, the same six-fetch budget, the same five
 * gates, the same ten-finding cap. The only two things it swaps are the ones
 * that need production:
 *
 *   - the page fetcher: global fetch here, the Worker's fetch in the route;
 *   - the model call: this script asks the free Gemini endpoint directly
 *     (GEMINI_API_KEY, the same provider the router's `gemini-openai` row
 *     points at) because the router needs Supabase to read its provider table.
 *     The deployed route uses `routeWithFreeQuota`, which is the paid-key-free
 *     rotation the gate protects.
 *
 * It writes nothing to production and sends nothing: the findings are printed
 * and, with --out, saved to a file. That is how a change to the ladder or to a
 * gate is proved before it can reach the ledger.
 *
 * GEMINI_API_KEY is read from the environment and never printed. Without it the
 * run still fetches the pages and says so, rather than pretending to extract.
 */

import fs from 'node:fs';
import {
  MAX_FETCHES,
  MAX_FINDINGS,
  MAX_PAGE_BYTES,
  MAX_MODEL_CALLS,
  OWNER_LANES,
  TARGET_ORDER,
  extractionSystemPrompt,
  runSweep,
} from '../apps/sierra-estates-realty/lib/server/research/core.ts';
import { buildAreaIndex, resolveArea } from '../apps/sierra-estates-realty/lib/server/research/area-resolver.ts';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const targetArg = flag('targets');
const targets = targetArg
  ? targetArg.split(',').map((t) => t.trim()).filter((t) => TARGET_ORDER.includes(t))
  : undefined;
const maxFindings = Number(flag('max-findings', MAX_FINDINGS));
const maxFetches = Number(flag('max-fetches', MAX_FETCHES));
const maxModelCalls = Number(flag('max-calls', MAX_MODEL_CALLS));
const seenPath = flag('seen');
const outPath = flag('out');
const json = has('json');

const seen = new Set(
  seenPath && fs.existsSync(seenPath) ? JSON.parse(fs.readFileSync(seenPath, 'utf8')).fingerprints ?? [] : [],
);

/** The ladder's own areas — the preview has no compounds table to resolve against. */
const knownAreas = new Set(['التجمع الخامس', 'القاهرة الجديدة', 'التجمع الثالث', 'مدينتي', 'الشيخ زايد']);
const areaIndex = buildAreaIndex(knownAreas);

async function fetchPage(source) {
  try {
    const res = await fetch(source.url, {
      redirect: 'follow',
      headers: {
        'user-agent': 'SierraEstates-ResearchSweep/1.0 (+https://sierra-estates.net)',
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'ar,en;q=0.8',
      },
      signal: AbortSignal.timeout(15_000),
    });
    const raw = await res.text();
    const text = raw.slice(0, MAX_PAGE_BYTES);
    return { url: source.url, finalUrl: res.url || source.url, ok: res.ok && text.length > 0, status: res.status, text, bytes: raw.length };
  } catch (err) {
    return { url: source.url, finalUrl: source.url, ok: false, status: 0, text: '', bytes: 0, error: String(err.message || err) };
  }
}

function stripFences(raw) {
  const trimmed = String(raw ?? '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

/** The free-tier model, the same one the Actions run uses. 2.5-flash is retired for new keys. */
/**
 * The free-tier model. A constant, not an env name: a new name here would be a
 * new contract entry (R10). Gemini Helium is the newest general model on the
 * free tier (AI Studio lists it released 18 Dec 2026) and its default thinking
 * level is high; the level is pinned below so a change of default cannot move
 * the run.
 */
const MODEL = 'gemini-helium';

/**
 * The output budget, in tokens. Thinking tokens are billed as output and count
 * against `max_tokens` on a thinking model, so 1600 was a trap: point this at
 * gemini-helium or gemini-4-neon at high/xhigh and the JSON closes before the
 * answer does. Google's own guidance is to leave the budget high and lower the
 * thinking level instead of setting a small max_tokens. 4000 costs nothing
 * unless it is used.
 */
const MAX_OUTPUT_TOKENS = 4000;

async function extract({ kind, question, pages }) {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) {
    return { ok: false, provider: 'none', findings: [], error: 'GEMINI_API_KEY is not set, so nothing was extracted' };
  }
  const body = pages.map((p, i) => `--- PAGE ${i + 1}: ${p.url}\n${p.text}`).join('\n\n');

  const call = () => fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.1,
      max_tokens: MAX_OUTPUT_TOKENS,
      reasoning_effort: 'high',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: extractionSystemPrompt(kind) },
        { role: 'user', content: `${question}\n\n${body}` },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  // One retry on a 429/5xx: the free tier answers 503 "high demand" often
  // enough that a single-shot preview would look broken when it is only busy.
  let res = await call();
  if (res.status === 429 || res.status >= 500) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    res = await call();
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return { ok: false, provider: `gemini:${MODEL}`, findings: [], error: `HTTP ${res.status}: ${detail.slice(0, 200)}` };
  }
  const payload = await res.json();
  const content = payload?.choices?.[0]?.message?.content ?? '';
  // A truncated answer is not a model that cannot write JSON. Name the one that
  // happened, so a run's error says which.
  if (payload?.choices?.[0]?.finish_reason === 'length') {
    return { ok: false, provider: `gemini:${MODEL}`, findings: [], error: `model_truncated_at_max_tokens(${MAX_OUTPUT_TOKENS})` };
  }
  try {
    const parsed = JSON.parse(stripFences(content));
    return { ok: true, provider: `gemini:${MODEL}`, findings: Array.isArray(parsed.findings) ? parsed.findings : [] };
  } catch {
    return { ok: false, provider: `gemini:${MODEL}`, findings: [], error: 'model_did_not_answer_json' };
  }
}

const result = await runSweep({
  fetchPage,
  extract,
  seen,
  book: new Set(),
  targets,
  maxFetches,
  maxFindings,
  maxModelCalls,
  lanes: OWNER_LANES,
  knownAreas,
  resolveArea: (raw) => resolveArea(raw, areaIndex)?.canonical ?? null,
});

if (outPath) {
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  if (seenPath) fs.writeFileSync(seenPath, JSON.stringify({ fingerprints: [...seen] }, null, 2));
}

if (json) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.status === 'ok' ? 0 : 1);
}

console.log(`research sweep — ${result.runAt} — status ${result.status} — provider ${result.provider ?? 'none'} — $0`);
for (const target of result.targets) {
  console.log(`  ${target.id}: ${target.findings} finding(s), ${target.fetched}/${target.sources} page(s) read${target.note ? ` — ${target.note}` : ''}`);
}
console.log(`  fetched: ${result.fetched.filter((f) => f.ok).length}/${result.fetched.length} ok`);
if (result.dropped.count) {
  console.log(`  dropped: ${result.dropped.count} (${Object.entries(result.dropped.reasons).map(([k, v]) => `${k} ${v}`).join(', ')})`);
}
if (result.findings.length) {
  console.log('\nfindings:');
  for (const finding of result.findings) {
    console.log(`• [${finding.target}] ${finding.bullet.split('\n')[0]}`);
    console.log(`  ${finding.source}`);
  }
} else {
  console.log('\n0 new — nothing cleared the quality gates.');
}
process.exit(result.status === 'ok' ? 0 : 1);
