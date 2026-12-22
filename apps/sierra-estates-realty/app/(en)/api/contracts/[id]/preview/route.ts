import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return NextResponse.json({
    success: true,
    contractId: id,
    title: `Sierra Reservation & Escrow Agreement · ${id}`,
    status: 'draft',
    jurisdiction: 'New Cairo, Arab Republic of Egypt',
    generatedAt: new Date().toISOString(),
  });
}
