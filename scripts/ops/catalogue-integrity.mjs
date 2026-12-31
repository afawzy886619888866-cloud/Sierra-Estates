#!/usr/bin/env node
/**
 * CATALOGUE INTEGRITY GUARD — the count must equal the pages that exist.
 *
 * WHY (2026-12-30). The catalogue advertised 181 units while 145 of those URLs
 * answered 404. Nothing in the system compared the two numbers, so the defect
 * survived a week of green runs: /api/listings/count read the KV snapshot and
 * was internally consistent, the sitemap agreed with it, and only a person
 * clicking a link could see the divergence.
 *
 * WHAT IT ASSERTS, in the order the failure would be read:
 *   1. the catalogue count and the number of unit URLs in the sitemap are equal
 *      (one number, two surfaces - a mismatch means one of them is stale);
 *   2. every unit URL the sitemap advertises answers 200 (no dead advertisement);
 *   3. the snapshot is recent enough to be today's catalogue.
 *
 * Run: node scripts/ops/catalogue-integrity.mjs [--base https://sierra-estates.net]
 *      [--max-age-hours 30] [--concurrency 2] [--json]
 * Exit: 0 clean · 1 a broken invariant · 2 could not check (network/site down).
 *
 * It reads only public endpoints. It changes nothing.
 */

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = argOf('--base', 'https://sierra-estates.net').replace(/\/+$/, '');
const MAX_AGE_HOURS = Number(argOf('--max-age-hours', '30'));
const CONCURRENCY = Math.max(1, Number(argOf('--concurrency', '2')));
const AS_JSON = args.includes('--json');

const log = (msg) => { if (!AS_JSON) console.log(`[catalogue-integrity] ${msg}`); };
const fail = (msg) => { console.error(`[catalogue-integrity] FAIL: ${msg}`); };

async function get(url, timeoutMs = 25000) {
  const res = await fetch(url, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: res.status, text: () => res.text() };
}

/** The unit URLs the sitemap advertises. */
function unitPaths(xml) {
  const paths = [];
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const url = m[1];
    const hit = url.match(/\/property\/([^/?#]+)\s*$/);
    if (hit) paths.push(`/property/${hit[1]}`);
  }
  return [...new Set(paths)];
}

/** Probe with bounded concurrency, keeping every non-200 so the report names it. */
async function probe(paths) {
  const bad = [];
  let ok = 0;
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= paths.length) return;
      const path = paths[i];
      let status = 0;
      let note = '';
      try {
        const res = await get(`${BASE}${path}`);
        status = res.status;
        // A 405/501 on HEAD-only infrastructure is not a dead page; GET settles it.
        if (status === 405 || status === 501) {
          const again = await get(`${BASE}${path}`);
          status = again.status;
        }
      } catch (err) {
        note = err instanceof Error ? err.message : String(err);
      }
      if (status === 200) ok += 1;
      else bad.push({ path, status, note });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, paths.length) }, worker));
  return { ok, bad };
}

async function main() {
  let count;
  let generatedAt = null;
  let paths;
  try {
    const countRes = await get(`${BASE}/api/listings/count`);
    if (countRes.status !== 200) throw new Error(`/api/listings/count answered ${countRes.status}`);
    const body = JSON.parse(await countRes.text());
    count = Number(body.count);
    generatedAt = body.generated_at || null;
    if (!Number.isFinite(count)) throw new Error(`count is not a number: ${JSON.stringify(body.count)}`);
    log(`catalogue says ${count} units (snapshot generated ${generatedAt ?? 'unknown'})`);

    const mapRes = await get(`${BASE}/sitemap.xml`);
    if (mapRes.status !== 200) throw new Error(`/sitemap.xml answered ${mapRes.status}`);
    paths = unitPaths(await mapRes.text());
    log(`sitemap advertises ${paths.length} unit URLs`);
  } catch (err) {
    fail(`could not read the catalogue: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  const problems = [];

  if (count !== paths.length) {
    problems.push(`catalogue count ${count} does not equal the ${paths.length} unit URLs the sitemap advertises`);
  }

  if (generatedAt) {
    const ageHours = (Date.now() - Date.parse(generatedAt)) / 3_600_000;
    if (!Number.isFinite(ageHours)) problems.push(`snapshot generated_at is unparseable: ${generatedAt}`);
    else if (ageHours > MAX_AGE_HOURS) {
      problems.push(`snapshot is ${ageHours.toFixed(1)}h old (limit ${MAX_AGE_HOURS}h) — the 03:40 UTC job has not written a fresh one`);
    }
  }

  log(`probing ${paths.length} unit URLs (concurrency ${CONCURRENCY})…`);
  const { ok, bad } = await probe(paths);
  log(`${ok} answered 200, ${bad.length} did not`);
  if (bad.length) {
    problems.push(`${bad.length} advertised unit URLs do not answer 200 (first five: ${bad.slice(0, 5).map((b) => `${b.path} -> ${b.status || b.note}`).join(', ')})`);
  }

  const report = {
    base: BASE,
    catalogueCount: count,
    snapshotGeneratedAt: generatedAt,
    sitemapUnitUrls: paths.length,
    served: ok,
    dead: bad.length,
    deadSample: bad.slice(0, 25),
    problems,
    ok: problems.length === 0,
  };

  if (AS_JSON) console.log(JSON.stringify(report, null, 2));
  if (problems.length) {
    for (const p of problems) fail(p);
    // One line that reads like a sentence in a run summary.
    fail(`${count} advertised, ${ok} served, ${bad.length} dead`);
    process.exit(1);
  }
  log('clean: every advertised unit resolves, and the count matches the sitemap');
}

main().catch((err) => {
  fail(err instanceof Error ? err.stack || err.message : String(err));
  process.exit(2);
});
