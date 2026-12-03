import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { code?: string };
  return NextResponse.json({
    success: true,
    code: body.code || '',
    message: 'Photo outreach request queued for owner contact.',
  });
}
