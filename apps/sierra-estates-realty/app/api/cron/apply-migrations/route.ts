import { NextRequest, NextResponse } from 'next/server';
import { Client } from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { logger } from '@/lib/logger';

/**
 * CRON / OPS: APPLY PENDING SCHEMA MIGRATIONS
 * ────────────────────────────────────────────
 * Applies pending SQL files from supabase/migrations/ at runtime, where the
 * database connection secret is available. The build-time script and this
 * route share a migration ledger, so whichever sees a usable connection first
 * applies each migration and the other no-ops.
 *
 * Safety:
 *  - Fail-closed CRON_SECRET auth (verifyCronRequest), same as every cron.
 *  - Postgres advisory lock serializes concurrent appliers (the runtime route
 *    and build-time script can never race).
 *  - public.schema_migrations tracks applied files by name + checksum;
 *    each migration runs in ONE transaction (rollback on error).
 *
 * NOT scheduled — deliberately manual-dispatch only (window: null in
 * lib/server/automation-jobs.ts). DDL moves from the migration
 * ledger only as a deliberate act: an authenticated call to this route, or
 * the GHA Automations workflow's apply-migrations dispatch (which requires
 * CRON_SECRET as a repository secret and Actions minutes to be available).
 */
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const ADVISORY_LOCK_KEY = 940011; // same key as scripts/apply-pending-migrations.mjs

function migrationsDir(): string | null {
  // Prebuild mirrors repo-root supabase/migrations into the app at
  // ./supabase/migrations so the Cloudflare build includes them in the
  // worker bundle (repo-root paths are unreachable at runtime).
  const candidates = [
    path.join(process.cwd(), 'supabase', 'migrations'),
    path.join(process.cwd(), '..', 'supabase', 'migrations'),
    path.join(process.cwd(), '..', '..', 'supabase', 'migrations'),
    path.join(process.cwd(), '..', '..', '..', 'supabase', 'migrations'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function sslFor(url: string): { ssl?: { rejectUnauthorized: false } } {
  try {
    const host = new URL(url.replace('postgres://', 'http://').replace('postgresql://', 'http://')).hostname;
    if (host === 'localhost' || host === '127.0.0.1') return {};
    return { ssl: { rejectUnauthorized: false } };
  } catch {
    return { ssl: { rejectUnauthorized: false } };
  }
}

/** pg lets sslmode/channel_binding URL params override programmatic ssl config
 * (which turned verify on against Supabase's own CA). Strip them so the
 * explicit `ssl: { rejectUnauthorized: false }` below is authoritative. */
function cleanUrl(url: string): string {
  return url
    .replace(/[?&]sslmode=[^&]*/g, '')
    .replace(/[?&]channel_binding=[^&]*/g, '')
    .replace(/[?&]sslrootcert=[^&]*/g, '')
    .replace(/\?$/, '');
}

/**
 * 2026-12-28: DDL has one home (`.github/workflows/deploy-supabase.yml`). This
 * route is retired; the applier below is kept, not deleted (PROJECT.md rule 1).
 * A function rather than a constant so the compiler does not treat the rest of
 * this file as unreachable code - the code is reachable, it is simply no longer
 * the door.
 */
function ddlRouteIsRetired(): boolean {
  return true;
}

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  // 2026-12-28: DDL has one home. `.github/workflows/deploy-supabase.yml` applies
  // `supabase/migrations/` through the Management API and then proves the write
  // reached the database. This route was the second door: it could apply the chain
  // from the Worker whenever POSTGRES_URL happened to be set, so "only the workflow
  // changes schema" was a fact about an unset environment variable rather than a
  // rule. It is closed by code now. The applier below is kept, not deleted (PROJECT.md
  // rule 1), and `scripts/guards/r51-write-home.mjs` keeps it closed.
  if (ddlRouteIsRetired()) {
    return NextResponse.json(
      {
        success: false,
        error: 'ddl_has_one_home',
        message:
          'Schema is applied by .github/workflows/deploy-supabase.yml and nowhere else. ' +
          'Dispatch that workflow (Actions -> Deploy Supabase) instead of calling this route.',
        workflow: '.github/workflows/deploy-supabase.yml',
      },
      { status: 410 },
    );
  }

  const rawCandidates = [process.env.POSTGRES_URL_NON_POOLING, process.env.POSTGRES_URL].filter(
    Boolean
  ) as string[];

  // Every one of these used to answer `success: true, skipped: true`, which a
  // scheduler reads as a healthy run. A cron that cannot do its job must say
  // so in a way the scheduler can see.
  if (rawCandidates.length === 0) {
    return NextResponse.json(
      {
        success: false,
        error: 'no_database_url',
        message:
          'Neither POSTGRES_URL_NON_POOLING nor POSTGRES_URL is set at runtime, so no migration can be applied. ' +
          'Real fix: set the connection string for this environment.',
      },
      { status: 503 },
    );
  }

  // A missing migration directory is NOT a success: it means the deploy that
  // was supposed to apply the chain had nothing to apply, and the caller
  // (Deploy Supabase workflow) must go red rather than green.
  const dir = migrationsDir();
  if (!dir) {
    return NextResponse.json(
      {
        success: false,
        error: 'migrations_directory_missing',
        message:
          'The bundled worker has no supabase/migrations directory, so there is nothing to apply from. ' +
          'The prebuild is supposed to mirror the repo directory into the app before the build; if this is the ' +
          'Worker, that step did not run. Real fix: make the prebuild part of the deploy, or read the migration ' +
          'list from the database.',
        lookedIn: [
          'supabase/migrations',
          '../supabase/migrations',
          '../../supabase/migrations',
          '../../../supabase/migrations',
        ],
      },
      { status: 503 },
    );
  }

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  if (files.length === 0) {
    return NextResponse.json(
      {
        success: false,
        error: 'no_migrations_bundled',
        message: `The migrations directory ${dir} exists but holds no .sql file, so a run would apply nothing.`,
      },
      { status: 503 },
    );
  }

  // Try each connection string with TLS forced permissive (Supabase presents
  // its own CA). First strategy that connects wins.
  const client = new Client({
    connectionString: cleanUrl(rawCandidates[0]),
    statement_timeout: 50_000,
    ...sslFor(rawCandidates[0]),
  });

  try {
    await client.connect();
  } catch (err: unknown) {
    const firstMessage = err instanceof Error ? err.message : String(err);
    logger.error('[apply-migrations] connection failed:', firstMessage);
    // Fallback: the other connection string (pooler vs direct).
    if (rawCandidates.length > 1) {
      const fallback = new Client({
        connectionString: cleanUrl(rawCandidates[1]),
        statement_timeout: 50_000,
        ...sslFor(rawCandidates[1]),
      });
      try {
        await fallback.connect();
      } catch (err2: unknown) {
        const secondMessage = err2 instanceof Error ? err2.message : String(err2);
        logger.error('[apply-migrations] fallback connection failed:', secondMessage);
        return NextResponse.json(
          {
            success: false,
            error: `both connection strings failed`,
            attempts: [
              { url: 'primary', error: firstMessage },
              { url: 'fallback', error: secondMessage },
            ],
          },
          { status: 502 }
        );
      }
      return applyPending(fallback, dir, files);
    }
    return NextResponse.json(
      { success: false, error: `connection failed: ${firstMessage}` },
      { status: 502 }
    );
  }

  return applyPending(client, dir, files);
}

async function applyPending(client: Client, dir: string, files: string[]): Promise<NextResponse> {
  const appliedNow: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        name       TEXT PRIMARY KEY,
        checksum   TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const { rows } = await client.query('SELECT name, checksum FROM public.schema_migrations');
    const applied = new Map(rows.map((r: { name: string; checksum: string }) => [r.name, r.checksum]));
    const mismatched: string[] = [];

    for (const file of files) {
      const filePath = path.join(dir, file);
      // 2026-12-20: probe each file. A directory that exists is not a file that
      // exists, and a missing file must be named, not skipped (RULES.md R7).
      if (!fs.existsSync(filePath)) {
        logger.error(`[apply-migrations] ${file} is listed in supabase/migrations but is not a file on this host - refusing to report success`);
        return NextResponse.json(
          {
            success: false,
            error: `${file} is listed in supabase/migrations but is not a file on this host`,
            applied: appliedNow,
          },
          { status: 500 }
        );
      }
      const sql = fs.readFileSync(filePath, 'utf8');
      // EOL-normalize before hashing: CI or Windows checkouts may produce
      // CRLF for *.sql while the repo stores LF — same SQL semantics, must ledger identically.
      const checksum = crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
      const seen = applied.get(file);
      if (seen === checksum) continue;
      if (seen && seen !== checksum) {
        // A recorded file whose content changed was never re-applied. Skipping
        // it silently is how a deploy reports success while the change is not
        // in the database — collect it and fail the whole call instead.
        logger.error(`[apply-migrations] ${file} checksum mismatch (edited after apply?) — FAILING`);
        mismatched.push(file);
        continue;
      }
      logger.info(`[apply-migrations] applying ${file}`);
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
        await client.query('COMMIT');
        applied.set(file, checksum);
        appliedNow.push(file);
      } catch (err: unknown) {
        await client.query('ROLLBACK');
        const message = err instanceof Error ? err.message : String(err);
        logger.error(`[apply-migrations] ${file} FAILED: ${message}`);
        return NextResponse.json(
          { success: false, error: `${file} failed: ${message}`, applied: appliedNow },
          { status: 500 }
        );
      }
    }

    const stillPending = files.filter((file) => !applied.has(file));
    const ok = mismatched.length === 0 && stillPending.length === 0;
    return NextResponse.json(
      {
        success: ok,
        applied: appliedNow,
        appliedCount: appliedNow.length,
        tracked: files.length,
        checksum_mismatch: mismatched,
        pending: stillPending,
        ...(ok ? {} : { error: 'ledger does not match the migration chain' }),
        timestamp: new Date().toISOString(),
      },
      { status: ok ? 200 : 500 }
    );
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
    } catch {
      /* already disconnected */
    }
    await client.end().catch(() => {});
  }
}
