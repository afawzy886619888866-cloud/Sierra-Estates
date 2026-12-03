import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let routerConfig = {
  primaryProvider: 'gemini-2.5-flash',
  fallbackProvider: 'claude-3.5-sonnet',
  routingPolicy: 'cost-latency-balanced',
  models: [
    { id: 'gemini-2.5-flash', provider: 'Google', latencyMs: 320, enabled: true },
    { id: 'claude-3.5-sonnet', provider: 'Anthropic', latencyMs: 640, enabled: true },
    { id: 'gpt-4o-mini', provider: 'OpenAI', latencyMs: 410, enabled: true },
  ],
};

export async function GET() {
  return NextResponse.json({ success: true, config: routerConfig });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Partial<typeof routerConfig>;
  routerConfig = { ...routerConfig, ...body };
  return NextResponse.json({ success: true, config: routerConfig });
}
