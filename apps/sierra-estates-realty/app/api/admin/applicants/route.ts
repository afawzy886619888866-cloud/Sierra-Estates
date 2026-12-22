/**
 * /api/admin/applicants — Recruitment & Applicant Management for the
 * Unified Admin Command Center (/admin/applicants).
 *
 * GET (staff) — reads the `applicants` security_invoker VIEW (migration 037),
 *               which aliases public.career_applications: one source of truth
 *               for recruitment, exposed under the command center's name.
 *               Staff access flows through the base table's RLS
 *               ("career_applications_staff_access"); the public intake form
 *               keeps INSERTing into career_applications directly.
 *
 *   ?status=new|pending_review|reviewed|hired|rejected
 *   ?q=free-text over name / email / phone / position
 *   ?limit=50 (1..200, newest first)
 */
import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';

/**
 * A database read that never comes back must not become a request that never
 * comes back. The console that calls this route waits on it before it renders
 * anything, so a stalled read used to leave the page on its loading line for
 * as long as the database was unhappy. Four seconds is comfortably longer than
 * this read takes when the database is healthy (measured at 0.95 s) and short
 * enough that a person is told what is happening instead of watching a spinner.
 */
const DB_READ_TIMEOUT_MS = 4_000;

class DbReadTimeoutError extends Error {
  constructor(table: string) {
    super(`${table} read did not return within ${DB_READ_TIMEOUT_MS} ms`);
    this.name = 'DbReadTimeoutError';
  }
}

function withReadTimeout<T>(work: PromiseLike<T>, table: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DbReadTimeoutError(table)), DB_READ_TIMEOUT_MS);
    Promise.resolve(work).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Full projection (migration 037 + 046: applicants view + cv_url + Module-3 scorecard columns). */
const SELECT_COLUMNS =
  'id,name,phone,email,position,experience,hasVehicle,biggestAchievements,' +
  'expectedSalary,realEstateKnowledge,availability,cvUrl,message,source,status,createdAt,updatedAt,' +
  'roleApplied,workMode,experienceYears,brokerage,scorecardRating,stage,stageNotes';

/** Fallback projection for databases that have not applied migration 037 yet. */
const SELECT_COLUMNS_PRE_MIGRATION =
  'id,name,phone,email,position,experience,hasVehicle,biggestAchievements,' +
  'expectedSalary,realEstateKnowledge,availability,message,source,status,createdAt,updatedAt';

/** Projection for databases with 037 (applicants view + cv_url) but not 046. */
const SELECT_COLUMNS_037 =
  'id,name,phone,email,position,experience,hasVehicle,biggestAchievements,' +
  'expectedSalary,realEstateKnowledge,availability,cvUrl,message,source,status,createdAt,updatedAt';

/**
 * Projection once 083 lands. `archived` is additive: a database without the
 * column answers with a column error and the route retries without it, so the
 * console keeps working if a deploy lands the code before the migration
 * (2026-12-21).
 */
const SELECT_COLUMNS_083 = `${SELECT_COLUMNS},archived`;

/**
 * Projection once 111 lands. `photo_url` is additive in the same way: a
 * database without the column answers with a column error and the route
 * retries without it, so the console keeps working if a deploy lands the code
 * before the migration (2026-12-22).
 */
const SELECT_COLUMNS_111 = `${SELECT_COLUMNS_083},photoUrl`;

const APPLICANT_STATUSES = new Set([
  'new',
  'pending_review',
  'reviewed',
  'hired',
  'rejected',
]);

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  try {
    const params = new URL(req.url).searchParams;
    const status = params.get('status') ?? '';
    // Archived rows are out of the funnel unless someone asks for them. The
    // rule on this database is archive, never delete, so there has to be a way
    // to see them without seeing them by default.
    const includeArchived = params.get('archived') === '1';
    const q = (params.get('q') ?? '').trim().toLowerCase();
    const limit = Math.min(
      Math.max(parseInt(params.get('limit') ?? '100', 10) || 100, 1),
      200,
    );

    const where: { column: string; value: unknown }[] = [];
    if (APPLICANT_STATUSES.has(status)) where.push({ column: 'status', value: status });
    if (!includeArchived) where.push({ column: 'archived', value: false });

    // The view carries the base table's columns; the records layer returns
    // them camelCased, identical to reading career_applications directly.
    // Pre-migration degrade: before 037 lands, the `applicants` view (and
    // cv_url) do not exist — fall back to the base table without the CV
    // column so the console stays usable.
    let migrationPending = false;
    let rows: Record<string, unknown>[];
    // Used only when the archived column is not there yet.
    const whereWithoutArchived = where.filter((entry) => entry.column !== 'archived');

    const read = async (table: string, select: string, filters: typeof where) =>
      (await withReadTimeout(
        listRecords(table, {
          select,
          where: filters,
          limit,
          orderBy: { column: 'createdAt', ascending: false },
        }),
        table,
      )) as Record<string, unknown>[];

    try {
      rows = await read('applicants', SELECT_COLUMNS_111, where);
    } catch (err) {
      const message = String(err instanceof Error ? err.message : err);
      // Four additive migrations, four degrades, in the order they landed.
      // 111 (photo) and 083 (archived) can be behind the code during a deploy;
      // 046 adds the Module-3 scorecard columns; 037 adds the view and cv_url
      // itself.
      if (/photo_url|photoUrl/i.test(message)) {
        try {
          rows = await read('applicants', SELECT_COLUMNS_083, where);
        } catch (err083) {
          const m083 = String(err083 instanceof Error ? err083.message : err083);
          if (/archived/i.test(m083)) {
            rows = await read('applicants', SELECT_COLUMNS, whereWithoutArchived);
          } else {
            migrationPending = true;
            rows = await read('career_applications', SELECT_COLUMNS_PRE_MIGRATION, whereWithoutArchived);
          }
        }
      } else if (/archived/i.test(message)) {
        rows = await read('applicants', SELECT_COLUMNS, whereWithoutArchived);
      } else if (/scorecard_rating|scorecardRating|stage_notes|stageNotes|role_applied|roleApplied|work_mode|workMode|experience_years|experienceYears|brokerage/i.test(message)) {
        try {
          rows = await read('applicants', SELECT_COLUMNS_037, whereWithoutArchived);
        } catch {
          migrationPending = true;
          rows = await read('career_applications', SELECT_COLUMNS_PRE_MIGRATION, whereWithoutArchived);
        }
      } else if (!/applicants|cv_url|cvUrl/i.test(message)) {
        throw err;
      } else {
        migrationPending = true;
        rows = await read('career_applications', SELECT_COLUMNS_PRE_MIGRATION, whereWithoutArchived);
      }
    }

    const filtered = q
      ? rows.filter((row) =>
          [row.name, row.email, row.phone, row.position, row.experience]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(q)),
        )
      : rows;

    const counts: Record<string, number> = {
      new: 0,
      pending_review: 0,
      reviewed: 0,
      hired: 0,
      rejected: 0,
    };
    for (const row of rows) {
      const s = String(row.status ?? 'new');
      counts[s] = (counts[s] ?? 0) + 1;
    }

    return NextResponse.json({
      rows: filtered,
      counts,
      total: rows.length,
      ...(migrationPending ? { migrationPending: true } : {}),
    });
  } catch (error) {
    // A stalled read is not a server error the console should wait on: answer
    // 200 with an empty funnel and a stated reason, so the page renders and
    // says what happened instead of hanging on its loading line.
    if (error instanceof DbReadTimeoutError) {
      logger.error('[ADMIN_APPLICANTS_READ_TIMEOUT]', error);
      return NextResponse.json({
        rows: [],
        counts: { new: 0, pending_review: 0, reviewed: 0, hired: 0, rejected: 0 },
        total: 0,
        degraded: true,
        reason: `The applicants read did not return within ${DB_READ_TIMEOUT_MS / 1000}s, so this list is empty rather than stalled. Nothing was changed; try again.`,
      });
    }
    logger.error('[ADMIN_APPLICANTS_API_ERROR]', error);
    return NextResponse.json(
      { error: 'Failed to load applicants.' },
      { status: 500 },
    );
  }
}
