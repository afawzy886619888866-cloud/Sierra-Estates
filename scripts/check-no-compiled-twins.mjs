#!/usr/bin/env node
/**
 * Fails when a compiled `.js` file is committed next to the `.ts`/`.tsx` it was
 * built from.
 *
 * These twins have broken the repository twice. They are invisible in review —
 * a diff of 400 generated files reads as noise — but they shadow their source
 * at runtime: Jest collects `__tests__/foo.test.js` as its own suite and fails
 * to parse it, and a stale twin of a migrated module silently serves the old
 * implementation. Both happened.
 *
 * The root cause each time was a tool emitting alongside the source. The root
 * tsconfig sets `noEmit`, so anything that appears here came from a separate
 * compiler; this check is the backstop for whatever that turns out to be.
 *
 * Pre-existing twins are grandfathered via ALLOWED below so the check can be
 * turned on without a mass deletion. Do not add to that list to silence a new
 * failure — delete the generated file and stop whatever emitted it.
 */
import { execFileSync } from 'node:child_process';

/** Twins that predate this check. Shrink this list; never grow it. */
const ALLOWED = new Set([
  // apps/automations twins REMOVED 2026-10-25 — the stale compiled mocks
  // (placeholder-scraping owner-search, fake-success owner-contact, mock
  // investor email-sender) were deleted and their .ts sources rewritten
  // real-provider-only. Never re-add compiled twins here.
  'apps/sierra-estates-realty/config/views.js',
  'apps/sierra-estates-realty/data/houyez-properties.js',
  'apps/sierra-estates-realty/data/mock-properties.js',
  'apps/sierra-estates-realty/mcp-servers/docusign-signing.mcp.js',
  'apps/sierra-estates-realty/mcp-servers/sierra-deals.mcp.js',
  'apps/sierra-estates-realty/mcp-servers/stripe-payments.mcp.js',
  'apps/sierra-estates-realty/types/crm.js',
  'apps/sierra-estates-realty/types/sierra-estates.js',
  'packages/api/whatsapp-webhook.js',
]);

// `git ls-files` emits one row per merge stage, so a path with an unresolved
// conflict appears up to three times. De-duplicate, or the report lists it twice.
const tracked = [
  ...new Set(
    execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\0')
      .filter(Boolean)
      .filter((p) => !p.includes('node_modules/'))
  ),
];

const sources = new Set(tracked.filter((p) => p.endsWith('.ts') || p.endsWith('.tsx')));

const offenders = tracked.filter((p) => {
  if (!p.endsWith('.js') || ALLOWED.has(p)) return false;
  const stem = p.slice(0, -'.js'.length);
  return sources.has(`${stem}.ts`) || sources.has(`${stem}.tsx`);
});

// A grandfathered entry that no longer exists is stale — report it so the list
// shrinks as the twins are cleaned up, rather than drifting out of date.
const trackedSet = new Set(tracked);
const staleAllowances = [...ALLOWED].filter((p) => !trackedSet.has(p));

if (offenders.length > 0) {
  console.error(
    `\n❌ ${offenders.length} compiled .js file(s) are committed beside their TypeScript source:\n`
  );
  for (const p of offenders) console.error(`   ${p}`);
  console.error(
    '\nDelete them and stop whatever emitted them (the root tsconfig sets noEmit).' +
      '\nThese shadow their source at runtime — Jest runs the .js twin as its own' +
      '\nsuite, and a stale twin of a migrated module serves the old code.\n'
  );
  process.exit(1);
}

if (staleAllowances.length > 0) {
  console.log(`note: ${staleAllowances.length} grandfathered entr(y|ies) no longer exist — remove from ALLOWED:`);
  for (const p of staleAllowances) console.log(`   ${p}`);
}

console.log(`✓ no compiled .js twins (${ALLOWED.size} grandfathered)`);
