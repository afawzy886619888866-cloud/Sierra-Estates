#!/usr/bin/env node
/**
 * Run every rule guard. Exit 1 if any rule is broken.
 *
 * `node scripts/guards/run-all.mjs`            all rules
 * `node scripts/guards/run-all.mjs r03`        one rule, by prefix
 */
import * as r01 from './r01-invented-product-data.mjs';
import * as r02 from './r02-contact-literals.mjs';
import * as r03 from './r03-ok-true-from-catch.mjs';
import * as r04 from './r04-derived-identifier.mjs';
import * as r05 from './r05-bounded-read-as-filter.mjs';
import * as r06 from './r06-green-skip.mjs';
import * as r07 from './r07-host-local-read.mjs';
import * as r08 from './r08-copy-numbers.mjs';
import * as r09 from './r09-single-backend.mjs';
import * as r10 from './r10-env-contract.mjs';
import * as r11 from './r11-status-honesty.mjs';
import * as r12 from './r12-locale-stylesheets.mjs';
import * as r13 from './r13-ci-check-attached.mjs';
import * as r14 from './r14-contact-in-ci.mjs';
import * as r16 from './r16-idle-research.mjs';
import * as r17 from './r17-unsourced-figures.mjs';
import * as r19 from './r19-dead-number.mjs';
import * as r20 from './r20-brand-name.mjs';
import * as r32 from './r32-price-sanity.mjs';
import * as r30 from './r30-deploy-proves-served-commit.mjs';
import * as r31 from './r31-migrations-mirror.mjs';
import * as r33 from './r33-page-exit-on-filtered-size.mjs';
import * as r34 from './r34-cron-records-its-run.mjs';
import * as r35 from './r35-phone-is-a-number.mjs';
import * as r36 from './r36-run-closes.mjs';
import * as r38 from './r38-dedupe-window-under-cadence.mjs';
import * as r39 from './r39-no-phantom-counter.mjs';
import * as r43 from './r43-normalizer-parity.mjs';
import * as r44 from './r44-mutation-log-covers-delete.mjs';
import * as r46 from './r46-a-green-names-its-evidence.mjs';
import * as r50 from './r50-two-tabs-and-a-read-only-view.mjs';
import * as r51 from './r51-write-home.mjs';
import * as r52 from './r52-refusal-shows-its-numbers.mjs';
import * as r53 from './r53-photo-hosts-agree.mjs';
import * as r54 from './r54-column-contract.mjs';
import * as r56 from './r56-no-session-material.mjs';
import * as r57 from './r57-push-helper-blocklist.mjs';
import * as r59 from './r59-language-route-links.mjs';
import * as r58 from './r58-harvester-writes-outside-public.mjs';
import * as r68 from './r68-metered-balance-carries-its-date.mjs';
import * as r72 from './r72-listing-date-on-card.mjs';

const GUARDS = [r01, r02, r03, r04, r05, r06, r07, r08, r09, r10, r11, r12, r13, r14, r16, r17, r19, r20, r30, r31, r32, r33, r34, r35, r36, r38, r39, r43, r44, r46, r50, r51, r52, r53, r54, r56, r57, r58, r59, r68, r72];
const filter = process.argv[2];
let failed = 0;

for (const guard of GUARDS) {
  // A filter may be given as the guard's id or as its file name: r19 and
  // r19-dead-number both mean the same guard (2026-12-23, when the enforcement
  // test ran every guard by file name and two of them silently matched nothing).
  if (filter && !guard.id.startsWith(filter) && !filter.startsWith(guard.id)) continue;
  let violations;
  try {
    violations = guard.check();
  } catch (err) {
    console.error(`FAIL ${guard.id} — ${guard.title}`);
    console.error(`  guard could not run: ${err instanceof Error ? err.message : String(err)}`);
    failed += 1;
    continue;
  }
  if (violations.length === 0) {
    console.log(`PASS ${guard.id} — ${guard.title}`);
    continue;
  }
  failed += 1;
  console.error(`FAIL ${guard.id} — ${guard.title}`);
  for (const v of violations) console.error(`  ${v.file}:${v.line}  ${v.why}`);
}

if (failed > 0) {
  console.error(`\n${failed} rule(s) broken. RULES.md names each rule and the check that enforces it.`);
  process.exit(1);
}
console.log('\nAll rules hold.');
