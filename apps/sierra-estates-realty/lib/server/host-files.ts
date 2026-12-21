import { NextResponse } from 'next/server';

/**
 * A route that reads the server's own disk cannot work on the deployed Worker.
 *
 * The failure this answers (2026-12-20, RULES.md R7): five routes read files
 * relative to `process.cwd()`. On the operator's machine the files are there;
 * on the Cloudflare Worker there is no such disk, and the routes returned an
 * empty list or `skipped: true` — which reads as "nothing there" when the truth
 * is "this route cannot run here at all".
 *
 * Moving the data to Postgres or KV is the real fix, and it is a bigger job
 * than a patch. Until then the route says what is wrong, in words a person can
 * act on, and answers 503 so a scheduler sees a failure instead of a quiet
 * success.
 */
export const HOST_FILESYSTEM_UNAVAILABLE = 'host_filesystem_unavailable';

export interface HostFileUnavailableOptions {
    /** The route path, as it appears in the URL. */
    route: string;
    /** What the route reads, in a person's words ("the Obsidian vault", "the inventory export"). */
    reads: string;
    /** The path it looked in on this runtime. */
    path: string;
    /** The change that makes the route work in production. */
    realFix: string;
}

export function hostFileUnavailable(options: HostFileUnavailableOptions): NextResponse {
    return NextResponse.json(
        {
            success: false,
            error: HOST_FILESYSTEM_UNAVAILABLE,
            route: options.route,
            message:
                `${options.route} reads ${options.reads} from ${options.path} on the server's local disk. ` +
                `The deployed Worker has no such disk, so this route cannot work there — this is not ` +
                `"nothing there". Real fix: ${options.realFix}.`,
            realFix: options.realFix,
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
}
