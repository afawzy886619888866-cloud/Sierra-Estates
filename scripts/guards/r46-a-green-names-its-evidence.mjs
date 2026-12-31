/**
 * R46 — a green names what it changed, and a red names why (RULES.md).
 *
 * Three greens were believed on 24 December 2026, and all three were about the
 * attempt rather than the effect:
 *
 *   1. The queue executor closed nothing, because work_queue_close refused the
 *      reason the attempt ceiling sends (needs_a_person). It caught the refusal,
 *      logged a warning and returned `ran: true, status: 'none'` — a green run
 *      that had closed nothing. The row stayed claimed, the lease expired, the
 *      pump requeued it, and the same wall was hit every fifteen minutes:
 *      attempts 22 to 24 in an hour, the board showing working=1 and nothing
 *      moving.
 *
 *   2. The work-queue pump answered 200 with `success: false` and no error
 *      field. The dispatcher could only record "Job reported an unsuccessful
 *      result (HTTP 200)" — eight times — and the step that failed lived in a
 *      response nobody kept.
 *
 *   3. production-smoke passed a deploy it had not tested: it probes the live
 *      site and never asks which commit is being served, so a deploy that did
 *      not ship was smoked against the old site and read green.
 *
 * The rule: a run's verdict comes from evidence of the effect, not from the
 * fact that something answered. Concretely, and only as far as a static check
 * can honestly go:
 *
 *   a. a cron route whose success is conditional must carry an `error` in the
 *      same body, because a conditional success can be false and the dispatcher
 *      reads `error` first;
 *   b. a worker that could not finish its item must not return a run-level
 *      success (`ran: true` with a `status` that means "nothing was closed");
 *   c. a deploy probe must name the commit it tested, or its green is about
 *      whatever was serving at the time.
 *
 * The run-time half of this rule — the dispatcher recording a green without
 * evidence as `no_evidence` rather than as success — is a separate change and
 * is not something a static check can see.
 *
 * BASELINE. The three failures above are still in the tree, and a guard that
 * reddens main for inherited debt makes a real break indistinguishable from the
 * debt. So they are named here, with the sentence that says what each one is,
 * and only a NEW one fails the build. Removing a line from this map is how the
 * debt gets paid: the violation reappears and has to be fixed or re-declared.
 */
import { main, readText, trackedFiles, isEntrypoint } from './lib.mjs';

/**
 * When the named violations have to be gone (2026-12-24).
 *
 * A baseline with no end date is how a rule becomes decoration: the list grows,
 * nobody pays it, and the guard keeps saying green. So the debt has a date. From
 * this day the guard fails while anything is still in the baseline, and the
 * message says how many are left and which ones.
 *
 * The date is not the point; the direction is. Twelve is the number the tree
 * had on the day the rule was written, and it is only allowed to go down.
 */
export const PAID_BY = '2027-01-15';

export const id = 'r46-a-green-names-its-evidence';
export const title = 'a green names what it changed, and a red names why';

/** A body field that can carry evidence of the work. */
const EVIDENCE_KEY = /(evidence|runId|counts?|released|stopped|written|closed|imported|updated|sent|processed|planned|findings|url|sha|commit)\s*:/;

/** A cron route: the files the dispatcher calls. */
const CRON_ROUTE = /^apps\/sierra-estates-realty\/app\/api\/cron\/.*\/route\.[cm]?[jt]sx?$/;

/** Files that run a worker over queue rows. */
const WORKER = /^apps\/sierra-estates-realty\/lib\/server\/queue-executor\.ts$/;

/** The post-deploy probe, and the script it runs. */
const PROBES = [
  '.github/workflows/production-smoke.yml',
  'scripts/ops/sierra/smoke_production.sh',
];

/**
 * The three known violations, each with what it is. A violation is keyed by
 * `file::code` so that a second, different problem in the same file still fails.
 */
export const BASELINE = new Map([
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/work-queue/route.ts::conditional-success-without-error',
    'the pump answers 200 with success:false and no error field, so the dispatcher can only record "unsuccessful result (HTTP 200)"; fixed by pump-names-its-failure.patch',
  ],
  [
    'apps/sierra-estates-realty/lib/server/queue-executor.ts::run-green-after-refused-close',
    'a refused close returns ran:true with status none: the run is green while nothing was closed, and the claim is held until its lease expires',
  ],
  [
    '.github/workflows/production-smoke.yml::probe-names-no-commit',
    'production-smoke probes the live site and never asks which commit is being served, so a deploy that did not ship is smoked against the old site',
  ],
  [
    'scripts/ops/sierra/smoke_production.sh::probe-names-no-commit',
    'the smoke script probes the live site and never asks which commit is being served; the same probe as the workflow above',
  ],

  // ── The eight routes, named 2026-12-24 ──────────────────────────────────
  //
  // These are not eight more mistakes. They are the same shape as the three
  // above, found the moment the guard was pointed at the whole tree: a route
  // that answers 200 with `success: true` and says nothing about what changed.
  // Eight of them means the codebase's default is to answer without evidence,
  // which is why the rule needs a run-time half and not only this list.
  //
  // Each entry says what the route is and what its green should name, so the
  // person paying it has the sentence to write rather than a file to re-read.
  // PAID_BY below is when this list has to be empty.
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/check-availability-sla/route.ts::green-without-evidence',
    'the SLA watcher; its green should name how many listings it checked and how many breaches it raised',
  ],
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/expire-reservations/route.ts::green-without-evidence',
    'returns lapsed reservations to the market; its green should name how many listings it released and how many owner notifications it queued',
  ],
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/llm-catalog-refresh/route.ts::green-without-evidence',
    'probes every enabled free-LLM provider and stores what it discovers; its green should name how many providers answered and how many models it wrote',
  ],
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/maintenance/route.ts::green-without-evidence',
    'the daily hygiene audit that flags stale listings; its green should name how many it flagged and how many it left alone',
  ],
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/price-index/route.ts::green-without-evidence',
    'the monthly price-index snapshot; its green should name how many compounds it benchmarked and how many snapshots it wrote',
  ],
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/sync-leads/route.ts::green-without-evidence',
    'pulls Property Finder leads and drains the WhatsApp queue; its green should name leads pulled and messages queued',
  ],
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/sync-listings/route.ts::green-without-evidence',
    'pulls Property Finder listings; its green should name how many listings it read and how many it wrote',
  ],
  [
    'apps/sierra-estates-realty/app/(en)/api/cron/sync-master-sheet/route.ts::green-without-evidence',
    'asks the inventory workflow to run rather than reading the sheet itself; its green should name the workflow run it started, because the sync happens after the response',
  ],
]);

/** Line number of an offset, for a violation a reader can open. */
function lineOf(text, offset) {
  return text.slice(0, Math.max(0, offset)).split('\n').length;
}

/**
 * The checks, over one file. Pure: path and text in, violations out, so the
 * same code runs in CI and in a harness that feeds it a file from anywhere.
 */
export function violationsIn(file, text) {
  const found = [];

  // a. A conditional success must carry an error, because it can be false.
  if (CRON_ROUTE.test(file)) {
    const conditional = /success:\s*(?!true\b|false\b)[^,\n]+/.exec(text);
    const hasErrorField = /\berror:\s*/.test(text);
    if (conditional && !hasErrorField) {
      found.push({
        file,
        line: lineOf(text, conditional.index),
        code: 'conditional-success-without-error',
        why: 'success is computed, so the body can say false, and the body carries no error: the dispatcher can only record "unsuccessful result (HTTP 200)"',
      });
    }
    // d. A plain green with nothing in it to say what it did.
    const plain = /success:\s*true/.exec(text);
    if (plain && !EVIDENCE_KEY.test(text)) {
      found.push({
        file,
        line: lineOf(text, plain.index),
        code: 'green-without-evidence',
        why: 'the body reports success and carries nothing that names what changed',
      });
    }
  }

  // b. A worker that could not finish its item must not report a run that did.
  if (WORKER.test(file)) {
    const refused = /ran:\s*true[\s\S]{0,400}?status:\s*'none'/.exec(text);
    if (refused) {
      found.push({
        file,
        line: lineOf(text, refused.index),
        code: 'run-green-after-refused-close',
        why: "returns ran:true with status 'none': the run reads green while the item was never closed, and the claim is held until the lease expires",
      });
    }
  }

  // c. A deploy probe must name the commit it tested.
  if (PROBES.includes(file)) {
    if (!/(GITHUB_SHA|head_sha|head_commit|commit_sha|verify-served-commit|NEXT_PUBLIC_BUILD_SHA)/.test(text)) {
      found.push({
        file,
        line: 1,
        code: 'probe-names-no-commit',
        why: 'the probe never names the commit it tested, so a green is about whatever happened to be serving',
      });
    }
  }

  return found;
}

export function check() {
  const violations = [];
  const stillPresent = new Set();
  for (const file of trackedFiles()) {
    if (!(CRON_ROUTE.test(file) || WORKER.test(file) || PROBES.includes(file))) continue;
    for (const violation of violationsIn(file, readText(file))) {
      const key = `${violation.file}::${violation.code}`;
      if (BASELINE.has(key)) {
        stillPresent.add(key);
        console.log(`  known  ${violation.file}:${violation.line} — ${BASELINE.get(key)}`);
        continue;
      }
      violations.push({ file: violation.file, line: violation.line, why: violation.why });
    }
  }

  // The debt has a date (2026-12-24). Until PAID_BY these are known and named;
  // from that day the same entries are failures, because a baseline that never
  // has to shrink is a list of things nobody is going to fix.
  const due = Date.parse(PAID_BY);
  if (Number.isFinite(due) && Date.now() >= due && stillPresent.size > 0) {
    for (const key of stillPresent) {
      violations.push({
        file: key.split('::')[0],
        line: 1,
        why: `named in the baseline and still here after ${PAID_BY}: ${BASELINE.get(key)}`,
      });
    }
  }

  // A baseline entry whose violation is gone has to be removed from the list.
  // Not a failure - the count going down is the point - but the list has to say
  // so, or it keeps claiming debt the tree no longer has.
  for (const key of BASELINE.keys()) {
    if (!stillPresent.has(key)) {
      console.log(`  paid   ${key} — no longer violates; remove it from BASELINE so the count shows the truth`);
    }
  }

  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
