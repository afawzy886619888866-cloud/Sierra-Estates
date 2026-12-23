#!/usr/bin/env node
/**
 * run-eval.mjs — score ANY model against the brain's golden set.
 *
 * The point of this file is that it knows nothing about which model it is
 * talking to. Two ways in, pick one:
 *
 *   1. An OpenAI-compatible HTTP endpoint (most providers, and most local
 *      servers, speak this):
 *
 *        EVAL_BASE_URL=https://api.example.com/v1 \
 *        EVAL_API_KEY=sk-... \
 *        EVAL_MODEL=some-model-name \
 *        node evals/brain-golden/run-eval.mjs
 *
 *   2. Any command you can run, which is how you test a model that speaks its
 *      own protocol. The command receives one JSON object on stdin —
 *      {"model": "...", "messages": [{"role":"system","content":"..."}, ...]} —
 *      and must print either {"text": "<model output>"} or the model's raw
 *      output on stdout:
 *
 *        node evals/brain-golden/run-eval.mjs \
 *          --command 'python3 my_adapter.py' --model my-model
 *
 * Options:
 *   --stage <name>     only run one stage (mode, extract, intent, canonicalize,
 *                      publish, dedupe, match, owner_reply)
 *   --ids A,B          only run these case ids
 *   --limit N          stop after N cases
 *   --out <path>       write the full result JSON here (default: results.json)
 *   --quiet            only print the summary
 *   --timeout <ms>     per-case timeout, default 90000
 *
 * Exit code 0 when every case passes, 1 when any case fails, 2 on a setup error.
 * No dependencies. Node 18+.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));

// ── args ────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(name);
  if (i < 0) return fallback;
  const next = argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
};
const STAGE = flag('--stage');
const IDS = flag('--ids') ? String(flag('--ids')).split(',').map((s) => s.trim()) : null;
const LIMIT = Number(flag('--limit', 0)) || 0;
const OUT = String(flag('--out', join(HERE, 'results.json')));
const QUIET = argv.includes('--quiet');
const TIMEOUT = Number(flag('--timeout', 90000));
const COMMAND = flag('--command');

const BASE_URL = process.env.EVAL_BASE_URL || '';
const API_KEY = process.env.EVAL_API_KEY || '';
const MODEL = flag('--model') || process.env.EVAL_MODEL || '';

// ── load ────────────────────────────────────────────────────────────────────
const cases = readFileSync(join(HERE, 'cases.jsonl'), 'utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l));
const schemas = JSON.parse(readFileSync(join(HERE, 'schemas.json'), 'utf8')).stages;

let selected = cases;
if (STAGE) selected = selected.filter((c) => c.stage === STAGE);
if (IDS) selected = selected.filter((c) => IDS.includes(c.id));
if (LIMIT) selected = selected.slice(0, LIMIT);

if (selected.length === 0) {
  console.error('No cases matched. Stages: ' + Object.keys(schemas).join(', '));
  process.exit(2);
}
if (!COMMAND && (!BASE_URL || !MODEL)) {
  console.error('Set EVAL_BASE_URL + EVAL_MODEL (and EVAL_API_KEY if the endpoint needs one), or pass --command.');
  process.exit(2);
}

// ── the prompt ──────────────────────────────────────────────────────────────
// One shape for every stage so a score is comparable across models. The model
// is told the job, the schema, and the house rules that are NOT its to invent.
const HOUSE_RULES = [
  'Return one JSON object and nothing else. No prose, no markdown fence.',
  'Never invent a value. If the input does not state it, the field is null.',
  'Prices are Egyptian pounds. 1 million = 1000000. "3.5m" = 3500000.',
  'A monthly rent above 400000 EGP is not a rent.',
  'If you are not sure, set needs_confirmation (or needs_human) true rather than guessing.',
];

function buildMessages(testCase) {
  const schema = schemas[testCase.stage];
  const system = [
    `You are one decision function inside a real-estate pipeline. Decision: ${schema.title}.`,
    '',
    'Output JSON schema:',
    JSON.stringify(schema, null, 2),
    '',
    'Rules:',
    ...HOUSE_RULES.map((r) => '- ' + r),
  ].join('\n');
  const user = JSON.stringify(testCase.input, null, 2);
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

// ── adapters ────────────────────────────────────────────────────────────────
async function callHttp(messages) {
  const res = await fetch(`${BASE_URL.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {}),
      ...(process.env.EVAL_EXTRA_HEADERS ? JSON.parse(process.env.EVAL_EXTRA_HEADERS) : {}),
    },
    body: JSON.stringify({ model: MODEL, messages, temperature: 0 }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.text ?? '';
  if (!text) throw new Error('empty completion');
  return text;
}

function callCommand(messages) {
  return new Promise((resolve, reject) => {
    const child = spawn(COMMAND, { shell: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('adapter timeout')); }, TIMEOUT);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`adapter exit ${code}: ${err.slice(0, 300)}`));
      try {
        const parsed = JSON.parse(out);
        resolve(typeof parsed === 'string' ? parsed : (parsed.text ?? parsed.output ?? JSON.stringify(parsed)));
      } catch { resolve(out); }
    });
    child.stdin.end(JSON.stringify({ model: MODEL, messages }));
  });
}

// ── scoring ─────────────────────────────────────────────────────────────────
// Documented in README.md. Deliberately blunt: a price is either the right
// number or it is not. Areas get half a metre. Lists compare as sets.
const NUMERIC_TOLERANCE = { area_sqm: 0.5, garden_area_sqm: 0.5 };

function sameNumber(key, expected, got) {
  if (typeof expected !== 'number' || typeof got !== 'number') return expected === got;
  const tol = NUMERIC_TOLERANCE[key] ?? 0;
  return Math.abs(expected - got) <= tol;
}

function normaliseScalar(v) {
  if (typeof v === 'string') return v.trim();
  return v;
}

function compare(expected, got, path = '') {
  const problems = [];
  for (const [key, exp] of Object.entries(expected)) {
    const g = got == null ? undefined : got[key];
    if (Array.isArray(exp)) {
      const gset = new Set((Array.isArray(g) ? g : []).map(normaliseScalar));
      const missing = exp.filter((e) => !gset.has(normaliseScalar(e)));
      if (missing.length) problems.push(`${key}: missing ${JSON.stringify(missing)}`);
      continue;
    }
    if (typeof exp === 'number' || typeof g === 'number') {
      if (!sameNumber(key, exp, g)) problems.push(`${key}: expected ${exp}, got ${JSON.stringify(g)}`);
      continue;
    }
    if (exp === null) {
      if (g !== null && g !== undefined) problems.push(`${key}: expected null, got ${JSON.stringify(g)}`);
      continue;
    }
    if (normaliseScalar(exp) !== normaliseScalar(g)) {
      problems.push(`${key}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(g)}`);
    }
  }
  return problems;
}

function parseJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(raw); } catch { /* fall through */ }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch { /* fall through */ }
  }
  return null;
}

// ── run ─────────────────────────────────────────────────────────────────────
const results = [];
let passed = 0, failed = 0, errored = 0;
const perField = {};

for (const testCase of selected) {
  const messages = buildMessages(testCase);
  let answerText = '', answer = null, error = null;
  try {
    answerText = COMMAND ? await callCommand(messages) : await callHttp(messages);
    answer = parseJson(answerText);
    if (answer === null) error = 'output was not JSON';
  } catch (e) {
    error = e.message;
  }

  const problems = error ? [error] : compare(testCase.expect, answer || {});
  const ok = problems.length === 0;
  if (ok) passed++; else if (error) errored++; else failed++;

  for (const key of Object.keys(testCase.expect)) {
    perField[key] = perField[key] || { seen: 0, wrong: 0 };
    perField[key].seen++;
    if (problems.some((p) => p.startsWith(key + ':'))) perField[key].wrong++;
  }

  results.push({
    id: testCase.id, stage: testCase.stage, ok, problems,
    expected: testCase.expect, got: answer, raw: ok ? undefined : answerText.slice(0, 800),
  });

  if (!QUIET) {
    const mark = ok ? 'PASS' : (error ? 'ERR ' : 'FAIL');
    console.log(`${mark}  ${testCase.id.padEnd(10)} ${testCase.stage.padEnd(13)} ${ok ? '' : problems.join(' | ')}`);
  }
}

const total = selected.length;
const byStage = {};
for (const r of results) {
  byStage[r.stage] = byStage[r.stage] || { total: 0, passed: 0 };
  byStage[r.stage].total++;
  if (r.ok) byStage[r.stage].passed++;
}

console.log('\n' + '─'.repeat(60));
console.log(`model: ${MODEL || '(via command)'}   cases: ${total}`);
console.log(`score: ${passed}/${total}  (${((passed / total) * 100).toFixed(1)}%)   failed: ${failed}   errors: ${errored}`);
for (const [stage, s] of Object.entries(byStage).sort()) {
  console.log(`  ${stage.padEnd(13)} ${s.passed}/${s.total}`);
}
console.log('weakest fields:');
Object.entries(perField)
  .filter(([, v]) => v.wrong > 0)
  .sort((a, b) => b[1].wrong / b[1].seen - a[1].wrong / a[1].seen)
  .slice(0, 8)
  .forEach(([k, v]) => console.log(`  ${k.padEnd(22)} wrong ${v.wrong}/${v.seen}`));

writeFileSync(OUT, JSON.stringify({
  model: MODEL || '(via command)',
  ran_at: new Date().toISOString(),
  total, passed, failed, errored,
  by_stage: byStage,
  per_field: perField,
  results,
}, null, 2));
console.log(`\nfull result: ${OUT}`);

process.exit(passed === total ? 0 : 1);
