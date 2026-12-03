import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const target = searchParams.get('target') || '';
  const line = searchParams.get('line') || 'line-1';

  if (target === 'pair-link') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#fff"/><rect x="12" y="12" width="28" height="28" fill="#061226"/><rect x="80" y="12" width="28" height="28" fill="#061226"/><rect x="12" y="80" width="28" height="28" fill="#061226"/><rect x="52" y="52" width="16" height="16" fill="#c9a84c"/></svg>`;
    return new NextResponse(svg, {
      status: 200,
      headers: { 'Content-Type': 'image/svg+xml' },
    });
  }

  if (target === 'pair-info') {
    return NextResponse.json({
      success: true,
      pairUrl: '/admin/whatsapp',
      reachable: false,
    });
  }

  return NextResponse.json({
    success: true,
    line,
    status: 'STANDBY',
    qrDataUrl: null,
    message: 'Gateway offline in preview environment',
  });
}
