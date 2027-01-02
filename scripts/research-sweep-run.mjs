#!/usr/bin/env node
/**
 * R16 — the research sweep, as the job that runs it.
 *
 *   node --experimental-strip-types scripts/research-sweep-run.mjs [--targets a,b] [--no-digest]
 *
 * WHERE THIS RUNS, AND WHY NOT IN THE WORKER. The first three production runs
 * were the cron route itself, and all three answered HTTP 503: 19.35 s, 11.5 s,
 * 4.6 s as the work shrank. A Worker that answers 401 instantly at the auth door
 * and dies inside the job is a Worker hitting a hard resource limit, not a slow
 * one — shaving the work only shortened the wall clock. This repository already
 * has the answer for that (brain-brief.yml, inventory-snapshot.yml): the work
 * runs in GitHub Actions, and the cron route only asks for it.
 *
 * So: `.github/workflows/research-sweep.yml` runs this file on the 3-hourly
 * slot, and `app/(en)/api/cron/research-sweep` dispatches that workflow. Same ladder,
 * same five gates, same $0 rule — the ladder is whole again, because a minute of
 * CPU in Actions costs nothing.
 *
 * THE PAID-KEY RULE IS UNCHANGED. `quotaFromEnv()` builds the same quota summary
 * the Worker's provider table produces, and `freeBudgetGate()` — the one place
 * the rule lives — decides. Only a free key runs; a paid-only environment is
 * refused before anything is fetched, and the refusal is written down.
 *
 * It writes: `unified_memory` keys `research_latest` and `research_seen`, and at
 * most one Telegram digest a day. It never writes a production table, never
 * messages an owner or a client, and never prints a contact.
 */

import { randomUUID } from 'node:crypto';
import {
  MAX_FETCHES,
  MAX_FINDINGS,
  MAX_PAGE_BYTES,
  MAX_MODEL_CALLS,
  OWNER_LANES,
  TARGET_ORDER,
  buildDigest,
  cairoDay,
  extractionSystemPrompt,
  fingerprint,
  freeBudgetGate,
  mergePending,
  retryDelaysFor,
  jitteredDelay,
  MAX_DIGEST_BULLETS,
  normalizeText,
  quotaFromEnv,
  runSweep,
} from '../apps/sierra-estates-realty/lib/server/research/core.ts';
import { buildAreaIndex, resolveArea } from '../apps/sierra-estates-realty/lib/server/research/area-resolver.ts';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT = process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_ADMIN_CHAT_ID || '';
/** The free-tier model. A constant, not an env name: a new name here would be a new contract entry (R10). */
/**
 * The free-tier model. A constant, not an env name: a new name here would be a
 * new contract entry (R10). Gemini Helium is the newest general model on the
 * free tier (AI Studio lists it released 18 Dec 2026) and its default thinking
 * level is high; the level is pinned below so a change of default cannot move
 * the run.
 */
const MODEL = 'gemini-helium';
/**
 * Free-tier models to try, in order, when MODEL is unavailable. Override with
 * SWEEP_FALLBACK_MODELS.
 *
 * 2026-12-25: the first rung was `gemini-2.5-flash`, and Google has switched it
 * off. The 06:25Z sweep failed both lanes that reached the ladder with
 * `404 ... "This model models/gemini-2.5-flash is no longer available to new
 * users. Please update your code to use models/gemini-3.5-flash-lite"`, so the
 * rung that was meant to catch a failure was itself the failure. The rung is now
 * the model the vendor names as the replacement; the primary above is untouched,
 * so this changes no run the primary still serves.
 */
const FALLBACK_MODELS = (process.env.SWEEP_FALLBACK_MODELS || 'gemini-3.5-flash-lite,gemini-flash-latest')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

/**
 * The output budget, in tokens. Thinking tokens are billed as output and count
 * against `max_tokens` on a thinking model, so 1600 was a trap: point this at
 * gemini-helium or gemini-4-neon at high/xhigh and the JSON closes before the
 * answer does. Google's own guidance is to leave the budget high and lower the
 * thinking level instead of setting a small max_tokens. 4000 costs nothing
 * unless it is used — and on 2026-12-22 it was used up: the operating-method
 * lane came back model_truncated_at_max_tokens(4000) on The Point's unit-exit
 * page, which the lane then reported as "0 findings from 1 page". A truncated
 * answer is not an empty one. 8000 leaves room for the thinking and the JSON.
 */
const MAX_OUTPUT_TOKENS = 8000;

/**
 * How much of one page the model is asked to read, in characters.
 *
 * The pages on this ladder run to tens of thousands of characters of boilerplate
 * around the part that matters, and a thinking model spends its budget on all
 * of it. The cap is what keeps one long page from eating the output budget the
 * answer needs.
 */
const MAX_PAGE_CHARS_FOR_MODEL = 20000;

const AGENT = 'analytics';
const CATEGORY = 'research';
const LATEST_KEY = 'research_latest';
const SEEN_KEY = 'research_seen';
const SEEN_LIMIT = 2000;
const LATEST_TTL = 60 * 60 * 24 * 30;
const SEEN_TTL = 60 * 60 * 24 * 180;

/**
 * The reason this run failed, in the file the workflow's reporting step reads.
 *
 * WHY (2026-12-24). This was written on the normal return path only, so every
 * throw before it - a missing Supabase key, a read that answered 500, anything
 * the sweep could not survive - left no file at all. The reporting step then
 * posted "workflow concluded failure" with an empty cause, the ledger normalized
 * that to "the job reported failure with no cause", and the admin board showed
 * the same row for a provider outage and for a broken sweep. The queue opened
 * four attempts on research-sweep and not one of them named the cause.
 *
 * Now every exit that fails writes it, including the one that throws.
 */
async function writeOutcome(payload) {
  const file = process.env.SWEEP_OUTCOME_FILE;
  if (!file) return;
  const { writeFile } = await import('node:fs/promises');
  await writeFile(file, JSON.stringify(payload)).catch(() => undefined);
}

function rest(path, method = 'GET', body, prefer) {
  if (!SUPABASE_URL || !SERVICE_KEY) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are both required');
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
      'content-type': 'application/json',
      accept: 'application/json',
      ...(prefer ? { prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function readMemory(key) {
  const res = await rest(`unified_memory?select=key,value,updated_at&agent_id=eq.${AGENT}&key=eq.${key}&limit=1`);
  if (!res.ok) throw new Error(`unified_memory read ${key}: HTTP ${res.status}`);
  const rows = await res.json();
  return rows[0] ?? null;
}

async function writeMemory(key, value, ttlSeconds) {
  const now = new Date();
  const row = {
    id: `${AGENT}:${key}`,
    agent_id: AGENT,
    session_id: null,
    category: CATEGORY,
    key,
    value,
    source: 'scripts/research-sweep-run.mjs',
    ttl_seconds: ttlSeconds ?? null,
    expires_at: ttlSeconds ? new Date(now.getTime() + ttlSeconds * 1000).toISOString() : null,
    updated_at: now.toISOString(),
  };
  const res = await rest('unified_memory', 'POST', row, 'resolution=merge-duplicates,return=minimal');
  if (!res.ok) throw new Error(`unified_memory write ${key}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/** The units we already sell, bounded to the newest 1,000 rows. */
async function readBook() {
  const res = await rest('listings?select=location_area,compound,price,area_sqm&order=created_at.desc&limit=1000');
  if (!res.ok) return { fingerprints: new Set(), scope: 'unreadable', readable: false };
  const rows = await res.json();
  const fingerprints = new Set(
    rows.map((row) =>
      fingerprint({
        area: row.location_area ?? null,
        compound: row.compound ?? null,
        price_egp: row.price == null ? null : Number(row.price),
        size_m2: row.area_sqm == null ? null : Number(row.area_sqm),
      }),
    ),
  );
  return { fingerprints, scope: `listings.location_area+compound+price+area_sqm, newest ${rows.length} rows`, readable: true };
}

async function readKnownAreas() {
  const areas = new Set(['التجمع الخامس', 'القاهرة الجديدة', 'التجمع الثالث', 'مدينتي', 'الشيخ زايد']);
  const res = await rest('compounds?select=name,zone&limit=1000');
  if (!res.ok) return { areas, scope: 'ladder areas only (compounds unreadable)' };
  const rows = await res.json();
  for (const row of rows) {
    for (const value of [row.name, row.zone]) {
      const name = String(value ?? '').trim();
      if (name) areas.add(name);
    }
  }
  return { areas, scope: `compounds(${rows.length} names) + ladder areas` };
}

async function fetchPage(source) {
  try {
    const res = await fetch(source.url, {
      redirect: 'follow',
      headers: {
        'user-agent': 'SierraEstates-ResearchSweep/1.0 (+https://sierra-estates.net)',
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'ar,en;q=0.8',
      },
      signal: AbortSignal.timeout(20_000),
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

/** One free model call per target. Gemini's free tier is the same row the router uses. */
async function extract({ kind, question, pages }) {
  const key = (process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || '').trim();
  if (!key) return { ok: false, provider: 'none', findings: [], error: 'no free model key in the environment' };
  const body = pages
    .map((p, i) => `--- PAGE ${i + 1}: ${p.url}\n${p.text.slice(0, MAX_PAGE_CHARS_FOR_MODEL)}`)
    .join('\n\n');
  const call = () =>
    fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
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
      signal: AbortSignal.timeout(90_000),
    });

  /**
   * One model, one retry ladder (2026-12-24).
   *
   * A 5xx or a timeout is capacity, not an answer: the ladder waits with jitter
   * and tries again. What comes back says whether trying a different model could
   * help - a 5xx or a timeout could, a 4xx or a bad JSON answer could not.
   */
  const callModel = async (model) => {
    const call = () =>
      fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: MAX_OUTPUT_TOKENS,
          reasoning_effort: 'high',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: extractionSystemPrompt(kind) },
            { role: 'user', content: `${question}\n\n${body}` },
          ],
        }),
        signal: AbortSignal.timeout(90_000),
      });

    let res;
    let attempts = 1;
    let lastError = '';
    // 2026-12-24: a call that never answered was fatal on its first attempt,
    // while a 5xx got three. Three lanes died that way in one run - "The
    // operation was aborted due to timeout" on attempt 1. A timeout is the same
    // kind of event: the request left, the answer did not come back. So it is
    // carried as status 0 and given the 5xx ladder.
    const callOnce = async () => {
      try {
        return await call();
      } catch (err) {
        lastError = (err instanceof Error ? err.message : String(err)).slice(0, 200);
        return { ok: false, status: 0 };
      }
    };
    const retriesFor = (r) => retryDelaysFor(r.status === 0 ? 500 : r.status);
    res = await callOnce();
    for (const waitMs of retriesFor(res)) {
      await new Promise((r) => setTimeout(r, jitteredDelay(waitMs)));
      res = await callOnce();
      attempts += 1;
      if (res.ok) break;
      if (retriesFor(res).length === 0) break;
    }
    if (!res.ok && res.status === 0) {
      return {
        ok: false,
        retryable: true,
        provider: `gemini:${model}`,
        findings: [],
        error: `request failed on attempt ${attempts}: ${lastError}`,
      };
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return {
        ok: false,
        retryable: res.status >= 500 || res.status === 429,
        provider: `gemini:${model}`,
        findings: [],
        error: `HTTP ${res.status} after ${attempts} attempt(s): ${detail.slice(0, 200)}`,
      };
    }
    const payload = await res.json();
    const content = payload?.choices?.[0]?.message?.content ?? '';
    // A truncated answer is not a model that cannot write JSON. Name the one
    // that happened, so a run's error says which.
    if (payload?.choices?.[0]?.finish_reason === 'length') {
      return {
        ok: false,
        retryable: false,
        provider: `gemini:${model}`,
        findings: [],
        error: `model_truncated_at_max_tokens(${MAX_OUTPUT_TOKENS})`,
      };
    }
    try {
      const parsed = JSON.parse(stripFences(content));
      return {
        ok: true,
        retryable: false,
        provider: `gemini:${model}`,
        findings: Array.isArray(parsed.findings) ? parsed.findings : [],
      };
    } catch {
      return {
        ok: false,
        retryable: false,
        provider: `gemini:${model}`,
        findings: [],
        error: 'model_did_not_answer_json',
      };
    }
  };

  // One provider outage took two nightly jobs down on 2026-12-24 without either
  // of them saying so: three attempts at one model, seconds apart, all 503
  // UNAVAILABLE. Another model on the same free tier is a different capacity
  // pool, so the lane walks the list instead of failing on the first one. The
  // models are free-tier Gemini on the same key - a paid provider is never
  // added here without the owner saying so.
  const models = [MODEL, ...FALLBACK_MODELS.filter((m) => m !== MODEL)];
  let last = null;
  for (const model of models) {
    const outcome = await callModel(model);
    if (outcome.ok) {
      if (model !== MODEL) console.log(`  answered by fallback model ${model} after ${MODEL} was unavailable`);
      return outcome;
    }
    last = outcome;
    if (!outcome.retryable) return outcome;
    if (models.length > 1 && model !== models[models.length - 1]) {
      console.log(`  ${model} unavailable (${outcome.error.slice(0, 120)}); trying the next free model`);
    }
  }
  return last;
}

async function sendDigest(text) {
  if (!TELEGRAM_TOKEN || !TELEGRAM_CHAT) return { ok: false, error: 'telegram not configured' };
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: TELEGRAM_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: false }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return { ok: false, error: `telegram HTTP ${res.status}` };
  const body = await res.json().catch(() => null);
  return { ok: true, messageId: body?.result?.message_id ?? null };
}

async function main() {
  const runAt = new Date().toISOString();
  const only = (flag('targets') || '')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => TARGET_ORDER.includes(t));

  // 1. the gate, before anything is spent
  const decision = freeBudgetGate(quotaFromEnv());
  if (!decision.ok) {
    // The refusal is written if the ledger is reachable; if it is not, the
    // refusal still prints and the run still exits without spending anything.
    await writeMemory(
      LATEST_KEY,
      { run_at: runAt, status: decision.status, cost_tier: 'free-$0', provider: null, targets: [], fetched: [], findings: [], dropped: { count: 0, reasons: {} }, book_scope: 'not read (nothing was spent)', reason: decision.reason },
      LATEST_TTL,
    ).catch(() => undefined);
    console.log(`no free budget — ${decision.reason}`);
    return 0;
  }
  console.log(`budget: ${decision.reason}`);

  // 2-4. the run
  const previous = await readMemory(LATEST_KEY).catch(() => null);
  const seenRow = await readMemory(SEEN_KEY).catch(() => null);
  const seen = new Set(Array.isArray(seenRow?.value?.fingerprints) ? seenRow.value.fingerprints : []);
  const book = await readBook();
  const known = await readKnownAreas();
  const areaIndex = buildAreaIndex(known.areas);

  const result = await runSweep({
    fetchPage,
    extract,
    seen,
    book: book.fingerprints,
    targets: only.length ? only : undefined,
    maxFetches: MAX_FETCHES,
    maxFindings: MAX_FINDINGS,
    maxModelCalls: MAX_MODEL_CALLS,
    lanes: OWNER_LANES,
    knownAreas: known.areas,
    resolveArea: (raw) => resolveArea(raw, areaIndex)?.canonical ?? null,
    now: new Date(runAt),
  });

  const findings = book.readable ? result.findings : result.findings.filter((f) => f.target !== 'owner-units');

  // 5. outputs
  //
  // A finding found AFTER today's digest must not wait for a run that happens to
  // be the next one on a new day and then be dropped because the digest only
  // ever carried the run's own findings. On 2026-12-22 the 01:27 digest went out
  // and the 09:25 run's six findings were never sent: the next digest would have
  // carried that later run's findings only. So the ledger keeps what has not
  // been delivered yet, and the next digest shows it first.
  // A ledger written before this change has no `pending` key: its `findings`
  // are what it owes him, unless the row says they were delivered.
  const prevValue = previous?.value ?? {};
  const previousPending = Array.isArray(prevValue.pending)
    ? prevValue.pending
    : prevValue.delivered === true
      ? []
      : Array.isArray(prevValue.findings)
        ? prevValue.findings
        : [];
  const mergedPending = mergePending(previousPending, findings);
  const PENDING_LIMIT = 40;
  const pending = mergedPending.slice(-PENDING_LIMIT);
  if (mergedPending.length > pending.length) {
    console.log(`pending capped at ${PENDING_LIMIT}: dropped ${mergedPending.length - pending.length} of the oldest undelivered finding(s)`);
  }
  const lastDigestAt = previous?.value?.last_digest_at ?? null;
  const wantDigest = !has('no-digest') && pending.length > 0 && (!lastDigestAt || cairoDay(lastDigestAt) !== cairoDay(runAt));
  const message = wantDigest ? buildDigest(pending, { runAt, provider: result.provider }) : null;
  const delivery = message ? await sendDigest(message) : null;
  const sent = delivery?.ok ? pending.slice(0, MAX_DIGEST_BULLETS) : [];
  const stillPending = delivery?.ok ? pending.slice(sent.length) : pending;

  const value = {
    run_at: runAt,
    status: result.status,
    cost_tier: 'free-$0',
    provider: result.provider,
    targets: result.targets,
    fetched: result.fetched,
    findings,
    dropped: result.dropped,
    book_scope: book.scope,
    area_scope: known.scope,
    last_digest_at: delivery?.ok ? runAt : lastDigestAt,
    delivered: Boolean(delivery?.ok),
    pending: stillPending,
    pending_count: stillPending.length,
    recent_runs: [...(Array.isArray(previous?.value?.recent_runs) ? previous.value.recent_runs : []), runAt].slice(-40),
  };
  await writeMemory(LATEST_KEY, value, LATEST_TTL);
  await writeMemory(SEEN_KEY, { fingerprints: Array.from(seen).slice(-SEEN_LIMIT), count: Math.min(seen.size, SEEN_LIMIT), updated_at: runAt }, SEEN_TTL);

  console.log(`status ${result.status} — provider ${result.provider ?? 'none'} — findings ${findings.length} — dropped ${result.dropped.count}${result.dropped.count ? ` (${Object.entries(result.dropped.reasons).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}`);
  console.log(`fetched ${result.fetched.filter((f) => f.ok).length}/${result.fetched.length} — digest ${delivery?.ok ? `sent (${delivery.messageId}, ${sent.length} bullet(s))` : delivery ? `failed: ${delivery.error}` : wantDigest ? 'not sent' : `not due — ${pending.length} finding(s) waiting for the next digest`}`);
  for (const target of result.targets) {
    // A lane that failed gets its own sentence. "0 findings from 1 page" reads
    // like an empty result, and a truncated answer is not an empty one.
    if (target.state === 'failed') {
      const error = String(target.error ?? 'unknown error');
      const sentence = /truncat/i.test(error)
        ? `the model's answer did not fit in ${MAX_OUTPUT_TOKENS} output tokens, so nothing was extracted`
        : `nothing was extracted: ${error}`;
      console.log(`  ${target.id} [failed]: ${sentence} (${target.fetched}/${target.sources} page(s) read)`);
      continue;
    }
    console.log(`  ${target.id} [${target.state}]: ${target.findings} finding(s) from ${target.fetched}/${target.sources} page(s)${target.note ? ` — ${target.note}` : ''}`);
  }
  const failedLanes = result.targets.filter((t) => t.state === 'failed');
  if (failedLanes.length) {
    console.log(`status ${result.status} — ${failedLanes.length} lane(s) failed: ${failedLanes.map((t) => t.id).join(', ')}`);
  }
  for (const finding of findings) {
    console.log(`• [${finding.target}] ${finding.bullet.split('\n')[0]}`);
    console.log(`  ${finding.source}`);
  }
  if (!findings.length) console.log('0 new — nothing cleared the quality gates.');

  // 2026-12-24: the ledger row this workflow writes said only "failed", so the
  // admin board could not tell a provider outage from a broken sweep. The reason
  // is known here, in the lane errors, and it is thrown away with the log. It
  // goes to a file the reporting step reads, with a flag for the case that
  // matters most: every failed lane failed because the provider said no.
  const outcomeFile = process.env.SWEEP_OUTCOME_FILE;
  if (outcomeFile) {
    const failed = result.targets.filter((t) => t.state === 'failed');
    const cause = failed
      .map((t) => `${t.id}: ${String(t.error ?? 'unknown').replace(/\s+/g, ' ').slice(0, 120)}`)
      .join(' | ');
    const providerOutage = failed.length > 0 && failed.every((t) =>
      /HTTP (429|5\d\d)|UNAVAILABLE|high demand|rate limit|aborted due to timeout/i.test(String(t.error ?? '')));
    await writeOutcome({
      status: result.status,
      provider: result.provider,
      // 2026-12-25: the number the run prints, carried to the ledger. A job
      // that declares a counter and never reports it is the same silence in a
      // new place, and this is the counter research-sweep declares.
      findings: findings.length,
      dropped: result.dropped.count,
      lanes_failed: failed.map((t) => t.id),
      provider_outage: providerOutage,
      cause: cause.slice(0, 400),
    });
  }

  return result.status === 'ok' ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch(async (err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`research sweep threw: ${message}`);
    // The throw is the case that reported nothing (2026-12-24): no cause file, so
    // the workflow posted a blank failure and the board could not say why. The
    // message that was only printed is now also written where the reporter reads.
    await writeOutcome({
      status: 'threw',
      provider: null,
      findings: 0,
      lanes_failed: [],
      provider_outage: /HTTP (429|5\d\d)|UNAVAILABLE|high demand|rate limit|aborted due to timeout/i.test(message),
      cause: message.slice(0, 400),
    });
    await writeMemory(
      LATEST_KEY,
      { run_at: new Date().toISOString(), status: 'failed', cost_tier: 'free-$0', provider: null, targets: [], fetched: [], findings: [], dropped: { count: 0, reasons: {} }, book_scope: 'not reached', error: message.slice(0, 500) },
      LATEST_TTL,
    ).catch(() => undefined);
    process.exitCode = 1;
  });
