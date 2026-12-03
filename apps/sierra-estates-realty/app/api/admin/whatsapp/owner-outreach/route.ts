import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let radarConfig = {
  continuous: false,
  cooldownSec: 120,
  dailyCap: 150,
  activeHours: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21],
};

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || 'radar';
  return NextResponse.json({
    success: true,
    action,
    config: radarConfig,
    report: {
      generated_at: new Date().toISOString(),
      cairo_time: new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo' }),
      window_hours: 2,
      sent_in_last_2h: 0,
      sent_today_total: 0,
      daily_cap: radarConfig.dailyCap,
      replies_in_last_2h: 0,
      top_cursor: 0,
      bottom_cursor: 0,
      total_candidates: 28,
      ready_lines: ['line-1'],
      sessions_used_2h: {},
      recent_sent: [],
    },
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Partial<typeof radarConfig> & { continuous?: boolean };
  if (typeof body.continuous === 'boolean') radarConfig.continuous = body.continuous;
  if (typeof body.dailyCap === 'number') radarConfig.dailyCap = body.dailyCap;
  return NextResponse.json({ success: true, config: radarConfig });
}
