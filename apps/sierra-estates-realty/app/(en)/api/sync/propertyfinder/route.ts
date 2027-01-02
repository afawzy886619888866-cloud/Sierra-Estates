import { NextResponse } from 'next/server';

/**
 * THIS ROUTE HAS NEVER SYNCED ANYTHING (2027-01-02)
 *
 * Until now it read the whole listings table and answered `success: true,
 * synced: <the number of rows>`; nothing was sent to Property Finder. A success
 * answer for a write that did not happen is what RULES.md R3 forbids. No page
 * calls it: its only mention is a row in the admin's API directory.
 *
 * The feed Property Finder reads is served by /api/feeds/property-finder.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  return NextResponse.json(
    {
      success: false,
      error: 'This route does not sync anything. The Property Finder feed is served by /api/feeds/property-finder.',
    },
    { status: 501 },
  );
}
