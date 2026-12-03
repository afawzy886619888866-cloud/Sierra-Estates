import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const logs = searchParams.get('logs');
  if (logs) {
    return NextResponse.json({
      success: true,
      slug: logs,
      logs: [
        `[${new Date().toISOString()}] workflow "${logs}" ready in local preview runtime.`,
      ],
    });
  }

  return NextResponse.json({
    success: true,
    health: {
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      tz: 'Africa/Cairo',
      supabase: false,
      running: [],
      gateway: { reachable: false, status: 'STANDBY' },
    },
    workflows: [],
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { slug?: string; action?: string };
  return NextResponse.json({
    success: true,
    slug: body.slug || 'whatsapp-dispatch',
    action: body.action || 'run',
    summary: 'Executed workflow step cleanly.',
  });
}
