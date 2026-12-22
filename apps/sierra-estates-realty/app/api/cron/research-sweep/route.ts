/**
 * CRON: GET /api/cron/research-sweep — R16's job.
 *
 * The rule (RULES.md R16): a free budget that is idle is spent on the business,
 * not on itself. Until this route existed the only job spending free tokens was
 * `idle-self-improve`, whose four targets are all about the code — harness
 * score, RAG accuracy, NLP seed, GitHub OSS radar — and which is scheduled on
 * the operator's PC at 03:30, so on a night the PC is off it does not run at
 * all. No code path had ever searched the open web for a unit, an area, a
 * competitor or a channel, which is why every owner in the book is one who
 * wrote to us first.
 *
 * WHAT IT DOES, in order, and nothing else:
 *   1. asks the free-budget gate whether a FREE provider is ready. A paid key
 *      never counts; if the answer is anything but "free", it records
 *      `no_free_budget` and exits 0 without spending anything;
 *   2. walks the ladder in his order — owner units, competitors, operating
 *      method, marketing — fetching at most six pages;
 *   3. makes ONE model call per target through `routeWithFreeQuota` ($0 tier);
 *   4. puts every returned finding through the five quality gates;
 *   5. writes `research_latest` + `research_seen` to `unified_memory`, and
 *      sends at most one digest a day, seven bullets at most, each with its
 *      link. No findings, no message.
 *
 * WHAT IT MAY NEVER DO (also asserted by scripts/guards/r16-idle-research.mjs):
 * write to listings, leads or client_requests; message an owner or a client;
 * call `routeChatCompletion`; name a paid provider key.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`. Dispatched on the existing
 * 3-hourly 25-minute slot (lib/server/cron-dispatch.ts) — no new scheduler, no
 * new secret, no migration, no new table.
 *
 * Query: `?targets=owner-units,competitors` narrows the ladder (the fleet's
 * `--idle` lanes use it), `?lane=<agent>` records which lane asked, `?digest=0`
 * suppresses the message.
 */
import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { beginSubrequestCount } from '@/lib/server/subrequest-count';
import { getApiFactoryQuotaSummary, routeWithFreeQuota } from '@/lib/llm/agent-router';
import {
  MAX_FETCHES,
  MAX_FINDINGS,
  MAX_MODEL_CALLS,
  OWNER_LANES,
  TARGET_ORDER,
  extractionSystemPrompt,
  fingerprint,
  freeBudgetGate,
  runSweep,
  targetById,
  type ExtractResult,
  type PageResult,
  type RawFinding,
  type ResearchSource,
  type ResearchTargetId,
} from '@/lib/server/research/core';
import {
  RECENT_RUNS_LIMIT,
  buildDigest,
  digestDue,
  loadLatest,
  loadSeen,
  saveLatest,
  saveSeen,
  type ResearchLatestValue,
} from '@/lib/server/research/ledger';
import { sendTelegramNotification } from '@/lib/services/TelegramNotifier';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * A page is read for facts, not archived. The cap is on the RAW response,
 * before markup is stripped (core.htmlToText keeps 12,000 characters of text):
 * these pages are ~1.3 MB of mostly <head> and scripts, and a 30 KB slice of
 * that contains no cards at all.
 */
const PAGE_CHAR_LIMIT = 400_000;
const FETCH_TIMEOUT_MS = 12_000;
const USER_AGENT = 'SierraEstates-ResearchSweep/1.0 (+https://sierra-estates.net)';

/** GET one ladder page. A failure is a fact about the source, never an exception. */
async function fetchPage(source: ResearchSource): Promise<PageResult> {
  try {
    const res = await fetch(source.url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const raw = await res.text();
    const text = raw.slice(0, PAGE_CHAR_LIMIT);
    return {
      url: source.url,
      finalUrl: res.url || source.url,
      ok: res.ok && text.length > 0,
      status: res.status,
      text,
      bytes: raw.length,
      ...(res.ok ? {} : { error: `HTTP ${res.status}` }),
    };
  } catch (err) {
    return {
      url: source.url,
      finalUrl: source.url,
      ok: false,
      status: 0,
      text: '',
      bytes: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function stripFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

/** One model call per target, on the $0 rotation. JSON only. */
async function extract(
  args: { target: ResearchTargetId; kind: 'unit' | 'claim'; question: string; pages: Array<{ url: string; text: string }> },
): Promise<ExtractResult> {
  const target = targetById(args.target);
  const system = extractionSystemPrompt(args.kind);
  const body = args.pages
    .map((page, index) => `--- PAGE ${index + 1}: ${page.url}\n${page.text}`)
    .join('\n\n');

  const result = await routeWithFreeQuota({
    agent: 'analytics',
    task: `research-sweep:${args.target}`,
    preferFast: true,
    temperature: 0.1,
    maxTokens: 1600,
    jsonMode: true,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: `${target?.question ?? args.question}\n\n${body}` },
    ],
  });

  if (!result.ok) {
    return { ok: false, provider: result.provider || 'none', findings: [], error: result.error || 'router_failed' };
  }

  try {
    const parsed = JSON.parse(stripFences(result.content)) as { findings?: unknown };
    const findings = Array.isArray(parsed.findings) ? parsed.findings : [];
    return {
      ok: true,
      provider: result.provider,
      // The model answered JSON; the gates decide what is true. Typed as the
      // shape the gates read, not validated here: a wrong type is dropped by a
      // gate, not crashed on.
      findings: findings.filter((f) => Boolean(f) && typeof f === 'object') as RawFinding[],
    };
  } catch {
    return { ok: false, provider: result.provider, findings: [], error: 'model_did_not_answer_json' };
  }
}

interface BookRead {
  fingerprints: Set<string>;
  scope: string;
  readable: boolean;
}

/**
 * The units we already sell, as fingerprints.
 *
 * Bounded on purpose: one page of the newest 1,000 listings, four columns. The
 * full table is 14k rows and the Worker's CPU budget is the reason the daily
 * snapshot runs in GitHub instead. The scope is recorded with the run so nobody
 * reads this as "the whole book".
 */
async function readBook(): Promise<BookRead> {
  try {
    const rows = await listRecords<{
      location_area?: string | null;
      compound?: string | null;
      price?: number | string | null;
      area_sqm?: number | string | null;
    }>('listings', {
      select: 'location_area,compound,price,area_sqm',
      orderBy: { column: 'created_at', ascending: false },
      limit: 1000,
    });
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
    return {
      fingerprints,
      scope: `listings.location_area+compound+price+area_sqm, newest ${rows.length} rows`,
      readable: true,
    };
  } catch (err) {
    logger.warn('[RESEARCH_SWEEP] book read failed', err instanceof Error ? err.message : String(err));
    return { fingerprints: new Set(), scope: 'unreadable', readable: false };
  }
}

/** Areas the system can name: the compounds table, plus the ladder's own areas. */
async function readKnownAreas(): Promise<{ areas: Set<string>; scope: string }> {
  const areas = new Set<string>(['التجمع الخامس', 'القاهرة الجديدة', 'التجمع الثالث', 'مدينتي', 'الشيخ زايد']);
  try {
    const rows = await listRecords<{ name?: string | null; zone?: string | null }>('compounds', {
      select: 'name,zone',
      limit: 1000,
    });
    for (const row of rows) {
      for (const value of [row.name, row.zone]) {
        const name = String(value ?? '').trim();
        if (name) areas.add(name);
      }
    }
    return { areas, scope: `compounds(${rows.length} names) + ladder areas` };
  } catch {
    return { areas, scope: 'ladder areas only (compounds unreadable)' };
  }
}

function parseTargets(raw: string | null): ResearchTargetId[] | undefined {
  if (!raw) return undefined;
  const wanted = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is ResearchTargetId => TARGET_ORDER.includes(value as ResearchTargetId));
  return wanted.length ? wanted : undefined;
}

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  try {
    return await runResearchSweep(req);
  } catch (err) {
    // The first production run (2026-12-22 02:15 EET) answered 503 and left no
    // row anywhere, so the failure had to be reconstructed from a workflow log.
    // A run that throws now writes why it threw before it re-throws.
    const message = err instanceof Error ? err.message : String(err);
    const runAt = new Date().toISOString();
    logger.error('[RESEARCH_SWEEP] run threw', message);
    await saveLatest({
      run_at: runAt,
      status: 'failed',
      cost_tier: 'free-$0',
      provider: null,
      targets: [],
      fetched: [],
      findings: [],
      dropped: { count: 0, reasons: {} },
      book_scope: 'not reached',
      error: message.slice(0, 500),
    }).catch(() => false);
    return NextResponse.json({ success: false, status: 'failed', error: message, runAt }, { status: 500 });
  }
}

async function runResearchSweep(req: NextRequest): Promise<NextResponse> {

  const subrequests = beginSubrequestCount();
  const runAt = new Date().toISOString();
  const params = req.nextUrl.searchParams;
  const targets = parseTargets(params.get('targets'));
  const lane = params.get('lane');
  const wantDigest = params.get('digest') !== '0';

  // -- 1. The gate, before anything is spent --------------------------------
  const quota = await getApiFactoryQuotaSummary().catch(() => null);
  const decision = freeBudgetGate(quota);

  if (!decision.ok) {
    const value: ResearchLatestValue = {
      run_at: runAt,
      status: decision.status,
      cost_tier: 'free-$0',
      provider: null,
      targets: [],
      fetched: [],
      findings: [],
      dropped: { count: 0, reasons: {} },
      book_scope: 'not read (nothing was spent)',
      ...(lane ? { lane } : {}),
    };
    const recorded = await saveLatest(value);
    logger.info('[RESEARCH_SWEEP] no free budget', { status: decision.status, reason: decision.reason });
    // `skipped` is the honest ledger status: nothing changes on the next fire
    // until a free provider is enabled, and a green `success` row would say the
    // research ran when it did not.
    return NextResponse.json({
      success: true,
      skipped: true,
      reason: 'no_free_budget',
      status: decision.status,
      budget: decision,
      findings: 0,
      recorded,
      runAt,
    });
  }

  // -- 2-4. The run ---------------------------------------------------------
  // A row BEFORE the work, the way the dispatcher opens its ledger row before a
  // job runs. Two production runs answered 503 and left nothing behind, so the
  // only record of them was a workflow log. A kill now leaves "started, never
  // finished" instead of silence.
  await saveLatest({
    run_at: runAt,
    status: 'running',
    cost_tier: 'free-$0',
    provider: null,
    targets: [],
    fetched: [],
    findings: [],
    dropped: { count: 0, reasons: {} },
    book_scope: 'not reached',
    ...(lane ? { lane } : {}),
  }).catch(() => false);

  const [seen, book, known] = await Promise.all([loadSeen(), readBook(), readKnownAreas()]);

  if (!book.readable) {
    // A gate that could not be checked is not a pass: without the book, a unit
    // cannot be shown to be one we do not hold, so owner-unit findings are
    // dropped rather than reported as new.
    logger.warn('[RESEARCH_SWEEP] book unreadable — owner-unit findings will be dropped');
  }

  const result = await runSweep({
    fetchPage,
    extract,
    seen,
    book: book.fingerprints,
    targets,
    maxFetches: MAX_FETCHES,
    maxFindings: MAX_FINDINGS,
    maxModelCalls: MAX_MODEL_CALLS,
    lanes: OWNER_LANES,
    knownAreas: known.areas,
    now: new Date(runAt),
  });

  const findings = book.readable
    ? result.findings
    : result.findings.filter((finding) => finding.target !== 'owner-units');

  // -- 5. Outputs -----------------------------------------------------------
  const previous = await loadLatest();
  const lastDigestAt = previous?.last_digest_at ?? null;
  const shouldDigest = wantDigest && findings.length > 0 && digestDue(lastDigestAt, new Date(runAt));

  let delivery: { ok: boolean; messageId?: number; error?: string } | null = null;
  if (shouldDigest) {
    const message = buildDigest(findings, { runAt, provider: result.provider });
    if (message) {
      delivery = await sendTelegramNotification(message, { role: 'ceo' }).catch((err) => ({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }

  const value: ResearchLatestValue = {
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
    ...(lane ? { lane } : {}),
    last_digest_at: delivery?.ok ? runAt : lastDigestAt,
    delivered: Boolean(delivery?.ok),
    recent_runs: [...(previous?.recent_runs ?? []), runAt].slice(-RECENT_RUNS_LIMIT),
  };

  const recorded = await saveLatest(value);
  await saveSeen(seen);

  const spend = subrequests.snapshot();
  const ok = result.status === 'ok' && recorded;

  logger.info('[RESEARCH_SWEEP] run', {
    status: result.status,
    findings: findings.length,
    dropped: result.dropped.count,
    provider: result.provider,
    delivered: Boolean(delivery?.ok),
    subrequests: spend.total,
  });

  if (!ok) {
    return NextResponse.json(
      {
        success: false,
        status: result.status,
        error: recorded ? 'research_run_failed' : 'ledger_write_failed',
        provider: result.provider,
        targets: result.targets,
        fetched: result.fetched,
        findings: findings.length,
        dropped: result.dropped,
        book_scope: book.scope,
        subrequests: spend,
        runAt,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    success: true,
    status: result.status,
    costTier: 'free-$0',
    provider: result.provider,
    targets: result.targets,
    fetched: result.fetched,
    findings: findings.length,
    bullets: findings.slice(0, 7).map((finding) => finding.bullet),
    dropped: result.dropped,
    book_scope: book.scope,
    area_scope: known.scope,
    budget: decision,
    delivered: Boolean(delivery?.ok),
    deliveryError: delivery && !delivery.ok ? delivery.error : undefined,
    recorded,
    subrequests: spend,
    runAt,
  });
}
