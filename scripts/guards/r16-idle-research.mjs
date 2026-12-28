/**
 * R16 — a free budget that is idle is spent on the business, not on itself.
 *
 * The failure this exists for (2026-12-22): the only job spending free tokens
 * was `/api/cron/idle-self-improve`, its four targets were all about the code,
 * and its schedule lived on the operator's PC — so in six weeks of free
 * capacity the system never once searched the open web for a unit, an area, a
 * competitor or a channel, and every owner in the book was one who wrote to us
 * first.
 *
 * What is checked, and why each one is checkable rather than aspirational:
 *
 *   1. The sweep exists and spends through `routeWithFreeQuota` — the $0
 *      rotation. `routeChatCompletion` would spend whatever provider sorts
 *      first, including a paid one, so its presence is a failure.
 *   2. No paid provider key is named in the research code. A paid key is his
 *      money, and R16 says the idle budget is free capacity only.
 *   3. THE GATE ITSELF IS RUN, not read: the core module is loaded with a
 *      paid-only quota fixture and must answer "not ready". A gate that says
 *      ready when the only key that exists is OPENAI_API_KEY would spend his
 *      money on the first fire, and no amount of reading the source proves it
 *      does not.
 *   4. A finding with no `source_url`, and a finding with a price and no
 *      evidence line, are both dropped by the same run. Same method: fixtures
 *      through the real gate.
 *   5. The digest cannot print more than seven bullets.
 *   6. Every agent in `agents/fleet.json` has an idle lane with real targets —
 *      an agent with no lane is an agent that sits quiet, which is the state
 *      R16 was written to end.
 *   7. The sweep writes no production row: `listings`, `leads` and
 *      `client_requests` appear in it only as reads, never as a write target.
 *
 * Red proof (recorded in RULES.md): delete `source_url` from the finding the
 * fixture builds → `FAIL r16 — research-sweep builds a finding with no
 * source_url`; weaken `freeBudgetGate` to ignore paid keys → `FAIL r16 — the
 * free-budget gate answers ready when the only key is a paid one`.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r16-idle-research';
export const title = 'idle free budget is spent on the business, and never on a paid key';

const ROUTE = 'apps/sierra-estates-realty/app/api/cron/research-sweep/route.ts';
const RUNNER = 'scripts/research-sweep-run.mjs';
const WORKFLOW = '.github/workflows/research-sweep.yml';
const CORE = 'apps/sierra-estates-realty/lib/server/research/core.ts';
const LEDGER = 'apps/sierra-estates-realty/lib/server/research/ledger.ts';
const FLEET = 'agents/fleet.json';
const JOBS = 'apps/sierra-estates-realty/lib/server/automation-jobs.ts';
const DISPATCH = 'apps/sierra-estates-realty/lib/server/cron-dispatch.ts';
const INGEST_ROUTE = 'apps/sierra-estates-realty/app/api/cron/research-ingest/route.ts';
const SWEEP_SOURCE = 'apps/sierra-estates-realty/lib/inventory/sweep-source.ts';
const QUEUE_ROUTE = 'apps/sierra-estates-realty/app/api/admin/queue/needs-media/route.ts';
const BENCHMARK_MODULE = 'apps/sierra-estates-realty/lib/server/research/market-benchmark.ts';
const BENCHMARK_DATA = 'ops/research/market-benchmark-2026-12-22.json';

/** Research code: the runner, the module it runs on, and the trigger. */
const RESEARCH_CODE = [RUNNER, ROUTE, CORE, LEDGER];

const PAID_NAMES = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY'];

/** Run the real gate against fixtures. Returns the answers, or an error. */
function probeCore() {
  const script = `
import { pathToFileURL } from 'node:url';
const core = await import(pathToFileURL(process.argv[1]).href);
const ctx = { fetched: new Set(['https://example.com/unit']), seen: new Set(), book: new Set() };
const unit = { title: 'a unit', area: 'التجمع الخامس', compound: 'Palm Hills', price_egp: 8296000, size_m2: 152,
  source_url: 'https://example.com/unit', evidence_line: '8,296,000 جنيه', owner_lane: 'listings-growth', action: 'add it' };
const answers = {};
answers.paidOnlyReady = core.freeBudgetGate({ activeReadyCount: 1, providers: [
  { slug: 'openai', enabled: true, hasKey: true, coolingDownUntil: null, apiKeyEnv: 'OPENAI_API_KEY' }] }).ok;
answers.paidSlugReady = core.freeBudgetGate({ activeReadyCount: 1, providers: [
  { slug: 'deepseek', enabled: true, hasKey: true, coolingDownUntil: null, apiKeyEnv: null }] }).ok;
answers.freeReady = core.freeBudgetGate({ activeReadyCount: 1, providers: [
  { slug: 'gemini-openai', enabled: true, hasKey: true, coolingDownUntil: null, apiKeyEnv: 'GEMINI_API_KEY,GOOGLE_AI_API_KEY' }] }).ok;
answers.coolingFree = core.freeBudgetGate({ activeReadyCount: 0, providers: [
  { slug: 'gemini-openai', enabled: true, hasKey: true, coolingDownUntil: '2999-01-01T00:00:00Z', apiKeyEnv: 'GEMINI_API_KEY' }] }).ok;
answers.noProviderDetail = core.freeBudgetGate({ activeReadyCount: 3 }).ok;
answers.validUnit = core.applyGates(unit, ctx).ok;
const noSource = { ...unit }; delete noSource.source_url;
answers.unitWithoutSource = core.applyGates(noSource, ctx);
answers.unitWithPriceNoEvidence = core.applyGates({ ...unit, evidence_line: null }, ctx);
answers.unitWithPhone = core.applyGates({ ...unit, evidence_line: '8,296,000 جنيه — 01000008384' }, ctx);
answers.unitNotFetched = core.applyGates(unit, { ...ctx, fetched: new Set() });
answers.paidOnlyFromEnv = core.freeBudgetGate(core.quotaFromEnv({ OPENAI_API_KEY: 'x', ANTHROPIC_API_KEY: 'y' })).ok;
answers.freeFromEnv = core.freeBudgetGate(core.quotaFromEnv({ GEMINI_API_KEY: 'x' })).ok;
// Dedupe is by fact, not by the sentence a model wrote. The same unit
// re-worded must hash the same, or a bullet he already received comes back as
// new on a later run (2026-12-22: the same Golden Square unit, twice).
answers.rewordedSameFingerprint = core.fingerprint(unit) === core.fingerprint({ ...unit, claim: 'a different sentence about the same unit' });
answers.otherPriceDifferentFingerprint = core.fingerprint(unit) !== core.fingerprint({ ...unit, price_egp: 9500000 });
answers.claimOnlyStaysDistinct = core.fingerprint({ claim: 'alpha', source_url: 'https://example.com/a' })
  !== core.fingerprint({ claim: 'beta', source_url: 'https://example.com/a' });
// A lane that fails must fail the run. Two lanes, one whose extraction errors,
// the other returning cleanly: the run cannot call itself ok.
const laneFetch = async (source) => ({ ok: true, status: 200, bytes: 120, text: '<html><body><p>8,296,000 EGP</p></body></html>', finalUrl: source.url });
const sweepDeps = (extract) => ({ fetchPage: laneFetch, extract, seen: new Set(), book: new Set(), now: new Date('2026-12-22T00:00:00Z') });
const partial = await core.runSweep({ ...sweepDeps(async ({ target }) => target === 'owner-units'
  ? { ok: false, provider: 'gemini:x', findings: [], error: 'HTTP 503: capacity' }
  : { ok: true, provider: 'gemini:x', findings: [] }), targets: ['owner-units', 'competitors'] });
answers.laneFailStatus = partial.status;
answers.laneFailState = partial.targets.find((t) => t.id === 'owner-units')?.state ?? null;
answers.laneFailError = partial.targets.find((t) => t.id === 'owner-units')?.error ?? null;
answers.laneFailOtherState = partial.targets.find((t) => t.id === 'competitors')?.state ?? null;
const allFail = await core.runSweep(sweepDeps(async () => ({ ok: false, provider: 'gemini:x', findings: [], error: 'HTTP 503: capacity' })));
answers.allLanesFailStatus = allFail.status;
const clean = await core.runSweep(sweepDeps(async () => ({ ok: true, provider: 'gemini:x', findings: [] })));
answers.cleanRunStatus = clean.status;
answers.cleanMarketingState = clean.targets.find((t) => t.id === 'marketing')?.state ?? null;
// 2026-12-27: owner units come from the feed's own listing data, and a unit
// with no compound is not a unit. The page below carries its cards in the same
// place Property Finder does — a JSON block inside a <script>, which htmlToText
// strips — so a run that only reads the rendered text finds nothing on it.
const feedHtml = (listings) => '<html><body><div>filters</div><script id="__NEXT_DATA__" type="application/json">'
  + JSON.stringify({ props: { pageProps: { searchResult: { listings } } } }) + '</script></body></html>';
const flat = (loc) => ({
  listing_type: 'property',
  property: {
    id: '1', title: 'a flat', price: { value: 8296000, currency: 'EGP', period: 'sell' },
    size: { value: 152, unit: 'sqm' }, bedrooms: '3', share_url: 'https://example.com/unit/1',
    listed_date: '2026-12-27T00:00:00Z',
    location: loc || { type: 'COMPOUND', name: 'Palm Hills', full_name: 'Palm Hills, التجمع الخامس, القاهرة' },
  },
});
const feed = feedHtml([flat(), flat({ type: 'STREET', name: 'شارع 28', full_name: 'شارع 28, التجمع الخامس, القاهرة' })]);
let modelCalls = 0;
const feedDeps = (seen) => ({
  fetchPage: async (source) => ({ ok: true, status: 200, bytes: feed.length, text: feed, finalUrl: source.url }),
  extract: async () => { modelCalls += 1; return { ok: true, provider: 'gemini:x', findings: [] }; },
  seen, book: new Set(), targets: ['owner-units'], resolveArea: () => 'التجمع الخامس',
  now: new Date('2026-12-27T00:00:00Z'),
});
const firstRun = await core.runSweep(feedDeps(new Set()));
answers.structuredFound = firstRun.findings.length;
answers.structuredFacts = firstRun.findings[0] ? firstRun.findings[0].compound + '|' + firstRun.findings[0].price_egp + '|' + firstRun.findings[0].size_m2 : null;
answers.structuredNoModelCall = modelCalls === 0;
answers.streetDropped = firstRun.dropped.reasons.unit_without_compound || 0;
const secondRun = await core.runSweep(feedDeps(new Set(firstRun.findings.map((f) => f.fingerprint))));
answers.secondRunFindings = secondRun.findings.length;
answers.secondRunAlreadyReported = secondRun.dropped.reasons.already_reported || 0;
answers.unitPromptRequiresCompound = /must name the compound/.test(core.extractionSystemPrompt('unit'));
// The same flat, spelled differently. Area is display, not identity: on
// 2026-12-22 the same unit hashed as new because the model wrote the district
// one way at 01:27 and another way at 09:25.
answers.areaSpellingSameFingerprint = core.fingerprint({ ...unit, area: 'التجمع الخامس' })
  === core.fingerprint({ ...unit, area: 'التجمع الخامس, مدينة القاهرة الجديدة, القاهرة' });
// A finding found after today's digest must reach the next one.
const older = { ...unit, fingerprint: 'fp-old', target: 'owner-units', lane: 'listings-growth', bullet: 'old bullet', source: 'https://example.com/unit' };
const newer = { ...unit, fingerprint: 'fp-new', target: 'competitors', lane: 'listings-growth', bullet: 'new bullet', source: 'https://example.com/x' };
const merged = typeof core.mergePending === 'function' ? core.mergePending([older], [newer, older]) : [];
answers.pendingKeepsOlderFirst = merged.length === 2 && merged[0].fingerprint === 'fp-old';
// A provider 5xx is a spike, not a verdict; a 429 is a rate limit; a 4xx is an
// answer. Each gets its own retry policy.
answers.retry5xx = typeof core.retryDelaysFor === 'function' ? core.retryDelaysFor(503) : [];
answers.retry429 = typeof core.retryDelaysFor === 'function' ? core.retryDelaysFor(429) : [];
answers.retry400 = typeof core.retryDelaysFor === 'function' ? core.retryDelaysFor(400) : ['retried'];
answers.digestCap = core.MAX_DIGEST_BULLETS;
answers.findingCap = core.MAX_FINDINGS;
answers.fetchCap = core.MAX_FETCHES;
answers.modelCallCap = core.MAX_MODEL_CALLS;
console.log(JSON.stringify(answers));
`;
  // An absolute path: a relative one is read as a bare package specifier.
  const corePath = fileURLToPath(new URL(`../../${CORE}`, import.meta.url));
  const proc = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script, corePath], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (proc.status !== 0) return { error: (proc.stderr || proc.stdout || 'the probe did not run').trim().slice(0, 400) };
  try {
    return { answers: JSON.parse(proc.stdout.trim().split('\n').pop()) };
  } catch {
    return { error: `the probe did not answer JSON: ${(proc.stdout || '').slice(0, 200)}` };
  }
}

/**
 * The benchmark, run through the real lookup. Returns the answers, or an error.
 *
 * The three rules the data came with are checked here rather than trusted in
 * prose: every published bucket carries its date and an n at or above the
 * minimum, a thin bucket refuses instead of quoting a number, and Dubizzle is
 * absent rather than inferred.
 */
function probeBenchmark() {
  const script = `
import { pathToFileURL } from 'node:url';
const fs = await import('node:fs');
const mod = await import(pathToFileURL(process.argv[1]).href);
const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const answers = {};
answers.asOf = data.as_of ?? null;
answers.minSample = data.min_sample ?? null;
answers.publishedRows = data.rows.length;
answers.thinRows = data.thin.length;
answers.everyRowHasN = data.rows.every((r) => Number.isFinite(r.n) && r.n >= data.min_sample);
answers.everyRowHasPages = data.rows.every((r) => Array.isArray(r.pages) && r.pages.length > 0);
answers.sourcesNamed = Array.from(new Set([...data.rows, ...data.thin].flatMap((r) => Object.keys(r.sources || {})))).sort();
const first = data.rows[0];
const hit = mod.lookupBenchmark(data, { compound: first.compound, unitType: first.unit_type, deal: first.deal });
answers.hitOk = hit.ok === true;
answers.hitHasDateAndN = hit.ok === true && hit.asOf === data.as_of && hit.n === first.n;
answers.hitSentence = hit.ok ? mod.describeBenchmark(hit) : null;
const thin = data.thin[0];
const refused = mod.lookupBenchmark(data, { compound: thin.compound, unitType: thin.unit_type, deal: thin.deal });
answers.thinRefused = refused.ok === false && refused.reason === 'thin_bucket' && refused.n === thin.n;
answers.thinSentence = refused.ok ? null : refused.detail;
const unknown = mod.lookupBenchmark(data, { compound: 'Nowhere Compound', unitType: 'Apartment', deal: 'sale' });
answers.unknownRefused = unknown.ok === false && unknown.reason === 'unknown_compound';
// The sentence shown beside a price. Within 25% says nothing; outside it says
// the number, the date and the n; a thin bucket says nothing at all.
const atMedian = mod.benchmarkFlag(data, { compound: first.compound, unitType: first.unit_type, deal: first.deal, price: first.median_egp });
const plusThirty = mod.benchmarkFlag(data, { compound: first.compound, unitType: first.unit_type, deal: first.deal, price: Math.round(first.median_egp * 1.3) });
answers.flagQuietAtMedian = atMedian === null;
answers.flagSpeaksAtThirty = Boolean(plusThirty && /30% above/.test(plusThirty.sentence) && plusThirty.n === first.n && plusThirty.asOf === data.as_of);
answers.flagSentence = plusThirty ? plusThirty.sentence : null;
const thinFlag = mod.benchmarkFlag(data, { compound: thin.compound, unitType: thin.unit_type, deal: thin.deal, price: thin.median_egp * 3 });
answers.flagSilentOnThin = thinFlag === null;
const unknownFlag = mod.benchmarkFlag(data, { compound: 'Nowhere Compound', unitType: 'Apartment', deal: 'sale', price: 1 });
answers.flagSilentOnUnknown = unknownFlag === null;
console.log(JSON.stringify(answers));
`;
  const modPath = fileURLToPath(new URL(`../../${BENCHMARK_MODULE}`, import.meta.url));
  const dataPath = fileURLToPath(new URL(`../../${BENCHMARK_DATA}`, import.meta.url));
  const proc = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script, modPath, dataPath], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (proc.status !== 0) return { error: (proc.stderr || proc.stdout || 'the probe did not run').trim().slice(0, 400) };
  try {
    return { answers: JSON.parse(proc.stdout.trim().split('\n').pop()) };
  } catch {
    return { error: `the benchmark probe did not answer JSON: ${(proc.stdout || '').slice(0, 200)}` };
  }
}

export function check() {
  const violations = [];
  const files = trackedFiles();

  // ── 1. the route exists, and spends through the free rotation ───────────
  if (!files.includes(ROUTE)) {
    violations.push({ file: ROUTE, line: 1, why: 'R16 has no job: the research-sweep route does not exist.' });
  }
  if (!files.includes(RUNNER)) {
    violations.push({ file: RUNNER, line: 1, why: 'R16 has no runner: scripts/research-sweep-run.mjs does not exist.' });
  }
  if (files.includes(RUNNER)) {
    const runner = readText(RUNNER);
    if (!/freeBudgetGate\s*\(/.test(runner)) {
      violations.push({ file: RUNNER, line: 1, why: 'the run does not consult freeBudgetGate, so it can spend a paid provider.' });
    }
    if (/routeChatCompletion\s*\(/.test(runner)) {
      violations.push({ file: RUNNER, line: 1, why: 'the run calls routeChatCompletion, which is not the $0 rotation.' });
    }
  }
  if (files.includes(RUNNER)) {
    const runnerText = readText(RUNNER);
    // A truncated answer is not an empty one. The lane line must say so in its
    // own sentence instead of "0 findings from 1 page".
    if (!/\[failed\]:/.test(runnerText)) {
      violations.push({ file: RUNNER, line: 1, why: 'a failed lane is printed as a findings count, so a truncated extraction reads like an empty result.' });
    }
    // 2026-12-27: the fetcher kept the first 400 KB of a 1.35 MB feed page and
    // the listings began at character 850,685, so the lane was asked for units
    // from a page that no longer had any.
    if (!/MAX_PAGE_BYTES/.test(runnerText)) {
      violations.push({ file: RUNNER, line: 1, why: 'the fetcher truncates the page at a fixed size again, so the listing data can sit past the cut and the lane reads a page with no units on it.' });
    }
    if (!/truncat/i.test(runnerText)) {
      violations.push({ file: RUNNER, line: 1, why: 'truncation is not named as its own failure, so it cannot be told apart from a page with nothing on it.' });
    }
  }
  if (files.includes(ROUTE)) {
    const route = readText(ROUTE);
    // The route is the trigger now: it must ask GitHub, and it must not do the
    // work itself (three 503s is what doing the work in the Worker cost).
    if (!/actions\/workflows\/\$\{WORKFLOW\}\/dispatches|actions\/workflows\/research-sweep\.yml\/dispatches/.test(route)) {
      violations.push({ file: ROUTE, line: 1, why: 'the route does not dispatch research-sweep.yml, so nothing runs the ladder.' });
    }
    if (/runSweep\s*\(/.test(route)) {
      violations.push({ file: ROUTE, line: 1, why: 'the route runs the sweep in the Worker, which answered 503 three times.' });
    }
    if (!/GITHUB_DISPATCH_TOKEN/.test(route) || !/status: 500/.test(route)) {
      violations.push({ file: ROUTE, line: 1, why: 'a dispatch that cannot be made must fail loudly (token check + 500), not answer a green.' });
    }
  }
  if (files.includes(WORKFLOW)) {
    const wf = readText(WORKFLOW);
    if (!/research-sweep-run\.mjs/.test(wf)) {
      violations.push({ file: WORKFLOW, line: 1, why: 'the workflow does not run scripts/research-sweep-run.mjs.' });
    }
  } else {
    violations.push({ file: WORKFLOW, line: 1, why: 'the research workflow is missing, so the trigger has nothing to ask for.' });
  }

  // ── 2. no paid key named in the research code ───────────────────────────
  for (const file of RESEARCH_CODE) {
    if (!files.includes(file)) continue;
    const text = readText(file);
    for (const name of PAID_NAMES) {
      // The gate's own list of paid names is the rule, not a violation.
      const occurrences = text.split(name).length - 1;
      const declared = file === CORE && /PAID_KEY_NAMES/.test(text);
      // core.ts is where the paid-key list lives, so a name there is the rule
      // itself (the list plus the prose that explains it). Everywhere else a
      // paid key has no business being named at all.
      if (occurrences > 0 && !declared) {
        violations.push({ file, line: 1, why: `names the paid key ${name}; the idle budget is free capacity only.` });
      }
    }
  }

  // ── 3–5. the gate, the finding gates and the caps, run for real ─────────
  const probe = probeCore();
  if (probe.error) {
    violations.push({ file: CORE, line: 1, why: `the R16 probe could not run the gate: ${probe.error}` });
  } else {
    const a = probe.answers;
    if (a.paidOnlyReady) {
      violations.push({ file: CORE, line: 1, why: 'the free-budget gate answers ready when the only key is a paid one (OPENAI_API_KEY).' });
    }
    if (a.paidSlugReady) {
      violations.push({ file: CORE, line: 1, why: 'the free-budget gate answers ready for a paid slug with no key env.' });
    }
    if (!a.freeReady) {
      violations.push({ file: CORE, line: 1, why: 'the free-budget gate refuses a ready free provider, so the sweep can never run.' });
    }
    if (a.coolingFree) {
      violations.push({ file: CORE, line: 1, why: 'the free-budget gate ignores a cooldown.' });
    }
    if (a.noProviderDetail) {
      violations.push({ file: CORE, line: 1, why: 'the free-budget gate answers ready with no provider detail, so it cannot prove a provider is free.' });
    }
    if (!a.validUnit) {
      violations.push({ file: CORE, line: 1, why: 'a well-formed finding on a fetched page is rejected by the quality gates.' });
    }
    // The reason matters, not just the rejection: a finding with no source_url
    // must fail AS a finding with no source_url, or the rule has quietly become
    // "some other check happened to catch it".
    if (a.unitWithoutSource.ok || a.unitWithoutSource.reason !== 'no_source_url') {
      violations.push({
        file: CORE,
        line: 1,
        why: `research-sweep builds a finding with no source_url and the gates answer "${a.unitWithoutSource.reason ?? 'accepted'}" instead of dropping it.`,
      });
    }
    if (a.unitWithPriceNoEvidence.ok || a.unitWithPriceNoEvidence.reason !== 'number_without_evidence_line') {
      violations.push({ file: CORE, line: 1, why: 'a price with no evidence line is not dropped for that reason.' });
    }
    if (a.unitWithPhone.ok || a.unitWithPhone.reason !== 'phone_in_payload') {
      violations.push({ file: CORE, line: 1, why: 'a phone number is not dropped for that reason (R2, R14).' });
    }
    if (a.unitNotFetched.ok || a.unitNotFetched.reason !== 'source_not_fetched_this_run') {
      violations.push({ file: CORE, line: 1, why: 'a finding whose URL this run never fetched is not dropped for that reason.' });
    }
    if (a.structuredFound !== 1) {
      violations.push({ file: CORE, line: 1, why: `a page whose listing data carries one compound unit yields ${a.structuredFound} finding(s), so the owner-units lane is not reading the page's own listings.` });
    }
    if (a.structuredFacts !== 'Palm Hills|8296000|152') {
      violations.push({ file: CORE, line: 1, why: `a structured unit came back as "${a.structuredFacts}" instead of compound|price|size, so the facts are not the page's.` });
    }
    if (!a.structuredNoModelCall) {
      violations.push({ file: CORE, line: 1, why: 'the owner-units lane spends a model call on a page that publishes its listings, so it can paraphrase a number the page already states.' });
    }
    if (!(a.streetDropped >= 1)) {
      violations.push({ file: CORE, line: 1, why: 'a listing whose page names a street instead of a compound is not dropped as unit_without_compound, so a note about an area reads as a unit.' });
    }
    if (a.secondRunFindings !== 0 || !a.secondRunAlreadyReported) {
      violations.push({ file: CORE, line: 1, why: 'the same feed read twice reports the same unit again, so a second run sends him what the first one already sent.' });
    }
    if (!a.unitPromptRequiresCompound) {
      violations.push({ file: CORE, line: 1, why: 'the unit prompt does not require a compound, so the model is free to answer with a sentence about a page.' });
    }
    if (!a.rewordedSameFingerprint) {
      violations.push({ file: CORE, line: 1, why: 'the same unit re-worded fingerprints differently, so a bullet he already received can come back as new.' });
    }
    if (!a.otherPriceDifferentFingerprint) {
      violations.push({ file: CORE, line: 1, why: 'two units at different prices share a fingerprint, so a real finding would be dropped as already_reported.' });
    }
    if (!a.claimOnlyStaysDistinct) {
      violations.push({ file: CORE, line: 1, why: 'two different claims with no unit facts share a fingerprint.' });
    }
    if (a.laneFailStatus === 'ok') {
      violations.push({ file: CORE, line: 1, why: 'a lane whose extraction failed still leaves the run status ok, so a dead lane reports success.' });
    }
    if (a.laneFailState !== 'failed') {
      violations.push({ file: CORE, line: 1, why: `a lane whose extraction failed is recorded as "${a.laneFailState}", not failed.` });
    }
    if (!a.laneFailError) {
      violations.push({ file: CORE, line: 1, why: 'the failed lane carries no error, so the record cannot say what broke.' });
    }
    if (a.allLanesFailStatus !== 'failed') {
      violations.push({ file: CORE, line: 1, why: `a run where every due lane failed reports "${a.allLanesFailStatus}", not failed.` });
    }
    if (a.cleanRunStatus !== 'ok') {
      violations.push({ file: CORE, line: 1, why: `a clean run reports "${a.cleanRunStatus}", so a lane that found nothing is treated as a failure.` });
    }
    if (a.cleanMarketingState !== 'no_source') {
      violations.push({ file: CORE, line: 1, why: `a lane with no verified source is recorded as "${a.cleanMarketingState}", so a dark rung looks like a broken one.` });
    }
    if (!a.areaSpellingSameFingerprint) {
      violations.push({ file: CORE, line: 1, why: 'the same unit fingerprints differently when the model spells the district differently, so he can be sent the same flat twice.' });
    }
    if (!a.pendingKeepsOlderFirst) {
      violations.push({ file: CORE, line: 1, why: 'a finding found after the last digest is not carried into the next one, so it is never sent.' });
    }
    // 2026-12-24: the ladder is three waits now (5 s, 20 s, 60 s). The pinned
    // value moved with core.ts in the same commit, which is the point of pinning
    // it: a change to the retry policy is a decision, and it leaves a diff.
    if (JSON.stringify(a.retry5xx) !== '[5000,20000,60000]') {
      violations.push({ file: CORE, line: 1, why: `a provider 5xx gets ${JSON.stringify(a.retry5xx)} of retry, not the three capacity retries (5 s, 20 s, 60 s), so one spike fails the lane.` });
    }
    if (!Array.isArray(a.retry429) || a.retry429.length !== 1) {
      violations.push({ file: CORE, line: 1, why: `a rate limit gets ${JSON.stringify(a.retry429)} of retry, not exactly one short one.` });
    }
    if (!Array.isArray(a.retry400) || a.retry400.length !== 0) {
      violations.push({ file: CORE, line: 1, why: 'a 4xx is retried, so a refusal is treated like a spike.' });
    }
    if (a.digestCap > 7) {
      violations.push({ file: LEDGER, line: 1, why: `the digest may print ${a.digestCap} bullets; the cap is 7.` });
    }
    if (a.findingCap > 10) {
      violations.push({ file: CORE, line: 1, why: `a run may report ${a.findingCap} findings; the cap is 10.` });
    }
    if (a.fetchCap > 6) {
      violations.push({ file: CORE, line: 1, why: `a run may fetch ${a.fetchCap} pages; the budget is 6.` });
    }
    if (a.modelCallCap > 4) {
      violations.push({ file: CORE, line: 1, why: `a run may make ${a.modelCallCap} model calls; the budget is one per target, four.` });
    }
    if (a.paidOnlyFromEnv) {
      violations.push({ file: CORE, line: 1, why: 'quotaFromEnv answers ready for a paid-only environment.' });
    }
    if (!a.freeFromEnv) {
      violations.push({ file: CORE, line: 1, why: 'quotaFromEnv refuses a free-only environment, so the Actions run can never start.' });
    }
  }

  // a finding enters the pipeline through the one door, and lands in a queue
  if (!files.includes(SWEEP_SOURCE) || !files.includes(INGEST_ROUTE)) {
    violations.push({ file: INGEST_ROUTE, line: 1, why: 'a finding stops at the review file: there is no ingest path from the sweep into inventory.' });
  } else {
    const ingest = readText(INGEST_ROUTE);
    if (!/runIngestion\s*\(/.test(ingest)) {
      violations.push({ file: INGEST_ROUTE, line: 1, why: 'the sweep findings do not go through runIngestion, so they enter inventory by a second door.' });
    }
    if (/from\(\s*['"]listings['"]\s*\)\s*\.\s*(insert|upsert)|insertRecord\(\s*['"]listings['"]/.test(ingest)) {
      violations.push({ file: INGEST_ROUTE, line: 1, why: 'the ingest route writes listings directly instead of through the pipeline.' });
    }
    const source = readText(SWEEP_SOURCE);
    if (!/advertiser:\s*'advertisement'/.test(source)) {
      violations.push({ file: SWEEP_SOURCE, line: 1, why: 'a sweep row does not record that it came from an advertisement, so it can read as owner supply.' });
    }
    if (!/SWEEP_SOURCE_CHANNEL\s*=\s*'r16-owner-sweep'/.test(source)) {
      violations.push({ file: SWEEP_SOURCE, line: 1, why: 'a sweep row does not carry its own source channel, so its provenance is lost.' });
    }
    if (!files.includes(QUEUE_ROUTE)) {
      violations.push({ file: QUEUE_ROUTE, line: 1, why: 'a unit that cannot publish has no queue to land in, so it is a report rather than work.' });
    } else {
      const queue = readText(QUEUE_ROUTE);
      if (!/REVIEW_REQUIRED/.test(queue)) {
        violations.push({ file: QUEUE_ROUTE, line: 1, why: 'the needs-media queue is not limited to rows the gate has held back.' });
      }
      if (!/hasPhoto/.test(queue) || !/hasContact/.test(queue)) {
        violations.push({ file: QUEUE_ROUTE, line: 1, why: 'the needs-media queue does not test for a missing photo and a missing contact.' });
      }
    }
  }

  // the market benchmark is readable, and keeps the rules it came with
  if (!files.includes(BENCHMARK_DATA)) {
    violations.push({ file: BENCHMARK_DATA, line: 1, why: 'the market benchmark is not in the repo, so no price check can read it.' });
  } else if (!files.includes(BENCHMARK_MODULE)) {
    violations.push({ file: BENCHMARK_MODULE, line: 1, why: 'the benchmark has no reader, so nothing can look a price up.' });
  } else {
    const bench = probeBenchmark();
    if (bench.error) {
      violations.push({ file: BENCHMARK_MODULE, line: 1, why: `the benchmark lookup could not run: ${bench.error}` });
    } else {
      const b = bench.answers;
      if (!b.asOf) {
        violations.push({ file: BENCHMARK_DATA, line: 1, why: 'the benchmark carries no date, so a price has no as-of.' });
      }
      if (!b.everyRowHasN) {
        violations.push({ file: BENCHMARK_DATA, line: 1, why: `a published bucket has fewer than ${b.minSample} listings, so a thin bucket is published as an average.` });
      }
      if (!b.everyRowHasPages) {
        violations.push({ file: BENCHMARK_DATA, line: 1, why: 'a published bucket carries no page list, so the number cannot be traced.' });
      }
      if (!b.hitOk || !b.hitHasDateAndN) {
        violations.push({ file: BENCHMARK_MODULE, line: 1, why: 'a lookup on a published bucket does not return its date and its n.' });
      }
      if (!b.thinRefused) {
        violations.push({ file: BENCHMARK_MODULE, line: 1, why: 'a bucket below the minimum sample returns a number instead of refusing, so a thin sample is quoted as an average.' });
      }
      if (!b.unknownRefused) {
        violations.push({ file: BENCHMARK_MODULE, line: 1, why: 'an unknown compound is answered instead of refused, so a price can be invented for a compound we do not cover.' });
      }
      if (!b.flagQuietAtMedian) {
        violations.push({ file: BENCHMARK_MODULE, line: 1, why: 'a price at the median still produces a benchmark sentence, so every unit reads as unusual.' });
      }
      if (!b.flagSpeaksAtThirty) {
        violations.push({ file: BENCHMARK_MODULE, line: 1, why: 'a price 30% above the median does not produce a sentence carrying the number, the date and the n.' });
      }
      if (!b.flagSilentOnThin) {
        violations.push({ file: BENCHMARK_MODULE, line: 1, why: 'a thin bucket produces a benchmark sentence, so a refusal is rendered as a number.' });
      }
      if (!b.flagSilentOnUnknown) {
        violations.push({ file: BENCHMARK_MODULE, line: 1, why: 'a compound the benchmark does not cover produces a sentence instead of silence.' });
      }
      if ((b.sourcesNamed || []).includes('dubizzle')) {
        violations.push({ file: BENCHMARK_DATA, line: 1, why: 'Dubizzle is named as a source; it answers 403 to a plain fetch and its absence must stay declared, not filled in.' });
      }
    }
  }

  if (files.includes(CORE) && !/slice\(0,\s*MAX_DIGEST_BULLETS\)/.test(readText(CORE))) {
    violations.push({ file: CORE, line: 1, why: 'the digest does not slice its bullets to MAX_DIGEST_BULLETS.' });
  }

  // ── 6. every agent has an idle lane with real targets ───────────────────
  if (!files.includes(FLEET)) {
    violations.push({ file: FLEET, line: 1, why: 'agents/fleet.json is missing, so no agent has an idle lane.' });
  } else {
    let fleet = null;
    try {
      fleet = JSON.parse(readText(FLEET));
    } catch (err) {
      violations.push({ file: FLEET, line: 1, why: `agents/fleet.json is not valid JSON: ${err.message}` });
    }
    const known = ['owner-units', 'competitors', 'operating-method', 'marketing'];
    for (const agent of fleet?.agents ?? []) {
      const lane = agent.when_idle;
      if (!lane || !Array.isArray(lane.targets) || lane.targets.length === 0) {
        violations.push({ file: FLEET, line: 1, why: `agent "${agent.id}" has no when_idle lane, so an idle bot sits quiet (R16).` });
        continue;
      }
      for (const target of lane.targets) {
        if (!known.includes(target)) {
          violations.push({ file: FLEET, line: 1, why: `agent "${agent.id}" names an unknown research target "${target}".` });
        }
      }
    }
  }

  // ── 7. the job is registered and dispatched ─────────────────────────────
  if (files.includes(JOBS) && !/name:\s*'research-sweep'/.test(readText(JOBS))) {
    violations.push({ file: JOBS, line: 1, why: 'research-sweep is not in AUTOMATION_JOBS, so nothing schedules it.' });
  }
  if (files.includes(DISPATCH) && !/jobs:\s*\[[^\]]*'research-sweep'/.test(readText(DISPATCH))) {
    violations.push({ file: DISPATCH, line: 1, why: 'research-sweep is not on any cron slot, so nothing fires it.' });
  }

  // ── 8. the sweep writes no production row ───────────────────────────────
  for (const file of RESEARCH_CODE) {
    if (!files.includes(file)) continue;
    const text = readText(file);
    for (const table of ['listings', 'leads', 'client_requests']) {
      const write = new RegExp(`(insertRecord|updateRecord|upsert|insert)\\s*\\(\\s*['"\`]${table}['"\`]`);
      if (write.test(text)) {
        violations.push({ file, line: 1, why: `writes to ${table}; the sweep reads the book, it never writes it.` });
      }
    }
  }

  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
