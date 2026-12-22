import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { POST as runAdminBotWorkflow } from '@/app/(en)/api/admin/bots/run/route';
import { unauthorizedResponse, verifyAdminRequest } from '@/lib/server/auth-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EMPTY_BODY = z.object({}).strict();

const WORKFLOW_BY_AGENT: Readonly<Record<string, string>> = {
  'scribe-agent': 'scribe',
  'curator-agent': 'curator',
  'closer-agent': 'closer',
  'matchmaker-agent': 'matchmaker',
};

function agentNotFound() {
  return NextResponse.json({ error: 'Unknown executable agent.' }, { status: 404 });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await verifyAdminRequest(request);
  if (!auth.authenticated) return unauthorizedResponse();

  const { id } = await params;
  if (!Object.prototype.hasOwnProperty.call(WORKFLOW_BY_AGENT, id)) {
    return agentNotFound();
  }
  const workflow = WORKFLOW_BY_AGENT[id];

  if (request.body !== null) {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }
    if (!EMPTY_BODY.safeParse(body).success) {
      return NextResponse.json({ error: 'This endpoint does not accept a request body.' }, { status: 400 });
    }
  }

  const headers = new Headers({ 'Content-Type': 'application/json' });
  for (const name of ['authorization', 'cookie', 'x-sbr-secret-key']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const delegatedRequest = new NextRequest(request.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ workflow }),
  });

  // The canonical executor repeats its staff authorization and workflow-schema
  // checks, then returns its actual success or downstream error response.
  return runAdminBotWorkflow(delegatedRequest);
}
