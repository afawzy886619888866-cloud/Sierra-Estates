import { NextResponse } from 'next/server';
import { getCompoundsHeatmapData } from '@/lib/services/compounds-heatmap-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const compounds = getCompoundsHeatmapData();
  return NextResponse.json({ success: true, compounds });
}
