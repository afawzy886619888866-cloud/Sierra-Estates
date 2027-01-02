/**
 * CRON: GET /api/cron/ingest-status — the read that never existed.
 *
 * `tier_ingest_runs` has been written since migration 070 and nothing served it,
 * so the only way to answer "what did the last ingest actually do?" was to open
 * the database by hand. On 2026-12-22 that cost most of a day: a dispatch that
 * read 1,100 Property Finder ads and wrote none reported `completed`, and the
 * counters that would have shown it were in a table no endpoint exposed.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`, the same as every cron route.
 *
 *   GET /api/cron/ingest-status            last 5 runs
 *   GET /api/cron/ingest-status?limit=20   last 20 (max 50)
 *   GET /api/cron/ingest-status?run=<uuid> one run
 *
 * The counters are returned as they are stored, including zeros. A zero is an
 * answer here, not a missing value: `pf_fetched: 1100, pf_inserted: 0` is the
 * sentence that names the bug.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { verifyCronRequest } from '@/lib/server/cron-auth';

export const dynamic = 'force-dynamic';

const COUNTERS = [
    'owner_fetched', 'owner_upserted', 'owner_merged', 'owner_skipped',
    'pf_fetched', 'pf_inserted', 'pf_skipped_owner', 'pf_skipped_dupe', 'pf_errors',
    'broker_fetched', 'broker_selected', 'broker_inserted', 'broker_skipped', 'broker_errors',
] as const;

export async function GET(req: NextRequest) {
    const denied = verifyCronRequest(req);
    if (denied) return denied;

    const runId = req.nextUrl.searchParams.get('run');
    const limit = Math.min(Math.max(Number(req.nextUrl.searchParams.get('limit') ?? 5) || 5, 1), 50);

    let query = getSupabaseAdmin()
        .from('tier_ingest_runs')
        .select(`id, mode, status, trigger, started_at, finished_at, ${COUNTERS.join(', ')}, warnings, report`)
        .order('started_at', { ascending: false })
        .limit(limit);
    if (runId) query = query.eq('id', runId);

    const { data, error } = await query;
    if (error) {
        return NextResponse.json(
            { error: 'Could not read tier_ingest_runs', detail: error.message },
            { status: 500 },
        );
    }

    // `warnings` on this table is a progress trail since migration 112: one line
    // per phase while the run goes, and the dispatcher sweep's reason appended
    // when a run is killed. A reader that prints the column raw puts six phase
    // lines in front of Ahmed; the last line is the one that says where the run
    // got to, and the count says how much came before it.
    // The select string is built from COUNTERS, so the client's type parser
    // cannot infer the row shape and hands back a ParserError. The row is read
    // as a plain record instead of being spread off an error type.
    const runs = ((data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => {
        const warnings = Array.isArray(row.warnings) ? (row.warnings as string[]) : [];
        return {
            ...row,
            warnings: warnings.length > 0 ? [warnings[warnings.length - 1]] : [],
            progressLines: warnings.length,
        };
    });
    return NextResponse.json({
        count: runs.length,
        // Said out loud so nobody reads an empty list as "the ingest is fine".
        note: runs.length === 0
            ? 'No tier_ingest_runs rows matched. That means the ingest has not run, not that it succeeded.'
            : undefined,
        runs,
        timestamp: new Date().toISOString(),
    });
}
