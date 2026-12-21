#!/usr/bin/env node
/**
 * deploy-supabase-apply.mjs — apply the migration chain to production and FAIL
 * the deploy when the chain did not actually reach the database.
 *
 * WHY THIS EXISTS (2026-12-21): "Deploy Supabase (schema + migrations)" was
 * green on commit 96ad867f while 20261221_079_drop_setup_bundle_tokens.sql had
 * not been applied — the table it drops still existed. Two causes, both silent:
 *
 *   1. every apply step was gated on `workflow_dispatch && inputs.dry_run ==
 *      false`, so a push to main touching supabase/** ran ONLY the static
 *      --dry-run and reported success;
 *   2. the applier script reconciled against supabase_migrations.schema_
 *      migrations, a table that does not exist on the project, so a real
 *      dispatch would have died before applying anything.
 *
 * This script is the apply path the workflow now uses. It calls the production
 * route /api/cron/apply-migrations (which holds the database credentials and
 * writes public.schema_migrations, the ledger with the real history) and then
 * CHECKS THE ANSWER:
 *
 *   · success must be true — the route applies or fails;
 *   · the worker's tracked file count must equal the repo's — a stale worker
 *     bundle (deploy still in flight) is retried for a few minutes and then
 *     fails the job loudly instead of reporting a migration applied that the
 *     worker never saw;
 *   · pending and checksum_mismatch must be empty.
 *
 * Exit codes: 0 applied/verified · 1 did not apply · 2 missing CRON_SECRET.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'supabase', 'migrations');
const ENDPOINT =
  process.env.SUPABASE_APPLY_URL || 'https://sierra-estates.net/api/cron/apply-migrations';
const SECRET = (process.env.CRON_SECRET || '').trim();
const ATTEMPTS = Number(process.env.APPLY_ATTEMPTS || 12);
const DELAY_MS = Number(process.env.APPLY_RETRY_MS || 15_000);

const repoFiles = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

async function attemptOnce() {
  const res = await fetch(ENDPOINT, {
    method: 'GET',
    headers: { Authorization: `Bearer ${SECRET}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 400) };
  }
  return { status: res.status, body };
}

async function main() {
  if (!SECRET) {
    console.error(
      '::error::CRON_SECRET is required to apply migrations: the production route /api/cron/apply-migrations is the only path that holds the database credentials. Never report a migration applied without it.',
    );
    process.exit(2);
  }
  if (!repoFiles.length) fail(`no migrations found in ${MIGRATIONS_DIR}`);

  console.log(`repo chain: ${repoFiles.length} migration file(s)`);

  for (let i = 1; i <= ATTEMPTS; i++) {
    let result;
    try {
      result = await attemptOnce();
    } catch (err) {
      console.error(`attempt ${i}/${ATTEMPTS}: request failed — ${err.message}`);
      if (i === ATTEMPTS) fail(`could not reach ${ENDPOINT}: ${err.message}`);
      await new Promise((r) => setTimeout(r, DELAY_MS));
      continue;
    }

    const { status, body } = result;
    const tracked = Number(body.tracked ?? 0);

    // The worker bundle is behind this commit: the Cloudflare deploy that
    // carries the new migration is probably still running. Wait for it, then
    // fail loudly rather than claim the migration was applied.
    if (status === 200 && body.success === true && tracked !== repoFiles.length) {
      console.error(
        `attempt ${i}/${ATTEMPTS}: worker bundle has ${tracked} migration(s), repo has ${repoFiles.length} — waiting for the deploy that carries this commit`,
      );
      if (i === ATTEMPTS) {
        fail(
          `the production worker still serves ${tracked} migration(s) while the repo has ${repoFiles.length}: this commit's migrations were NOT applied. Re-run after the Cloudflare deploy of this commit succeeds.`,
        );
      }
      await new Promise((r) => setTimeout(r, DELAY_MS));
      continue;
    }

    if (status !== 200 || body.success !== true) {
      const detail = body.error || JSON.stringify(body).slice(0, 400);
      fail(`migration apply failed (HTTP ${status}): ${detail}`);
    }

    const applied = Array.isArray(body.applied) ? body.applied : [];
    const pending = Array.isArray(body.pending) ? body.pending : [];
    const mismatch = Array.isArray(body.checksum_mismatch) ? body.checksum_mismatch : [];

    if (mismatch.length) {
      fail(`recorded migrations changed on disk and were never re-applied: ${mismatch.join(', ')}`);
    }
    if (pending.length) {
      fail(`migrations still not in the ledger after the apply: ${pending.join(', ')}`);
    }

    console.log(`applied ${applied.length} migration(s)`);
    for (const f of applied) console.log(`   ✅ ${f}`);
    console.log(
      `verified: the ledger matches all ${repoFiles.length} repo migration(s) (worker tracked ${tracked})`,
    );
    return;
  }
}

main().catch((err) => fail(`unexpected error: ${err.message}`));
