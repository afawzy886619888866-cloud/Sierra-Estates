import { NextRequest, NextResponse } from 'next/server';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { brain, brainIndex } from '@/lib/brain';

/**
 * The brain as the app knows it.
 *
 * BRAIN.md is generated at the repo root and imported as raw text at build
 * time, so this route never reads a filesystem, never calls GitHub, and never
 * consults a second copy: what it returns is the document from the commit this
 * build came from. The staleness check is the document's own rebuild time.
 *
 * ?index=1 returns the shape without the text, for a caller that only wants the
 * section list.
 */
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await verifyRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  if (searchParams.get('index') === '1') {
    return NextResponse.json({
      success: true,
      rebuiltAt: brain.rebuiltAt,
      commit: brain.commit,
      sourcesRead: brain.sourcesRead,
      sourcesTotal: brain.sourcesTotal,
      sections: brainIndex(),
    });
  }

  return NextResponse.json({
    success: true,
    rebuiltAt: brain.rebuiltAt,
    commit: brain.commit,
    commitSubject: brain.commitSubject,
    sourcesRead: brain.sourcesRead,
    sourcesTotal: brain.sourcesTotal,
    sections: brain.sections,
  });
}
