import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth';
import {
  claimNextHermesClientReply,
  completeHermesClientReply,
} from '@/lib/server/hermes-client-replies';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SERVER_INFO = {
  name: 'sierra-estates-hermes-client-replies',
  version: '1.0.0',
};

function authorised(request: Request): boolean {
  const expected = String(process.env.HERMES_CLIENT_REPLIES_TOKEN || '').trim();
  const header = request.headers.get('authorization') || '';
  const supplied = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim() || '';
  return Boolean(expected && supplied && safeEqual(supplied, expected));
}

function authError() {
  const configured = Boolean(String(process.env.HERMES_CLIENT_REPLIES_TOKEN || '').trim());
  return NextResponse.json(
    { error: configured ? 'unauthorized' : 'not_configured' },
    {
      status: configured ? 401 : 503,
      headers: { 'WWW-Authenticate': 'Bearer' },
    },
  );
}

function asToolResult(id: string | number, result: unknown) {
  return NextResponse.json({
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      isError: false,
    },
  });
}

export async function GET(request: Request) {
  if (!authorised(request)) return authError();
  return NextResponse.json({
    jsonrpc: '2.0',
    result: {
      protocolVersion: '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER_INFO,
    },
  });
}

export async function POST(request: Request) {
  if (!authorised(request)) return authError();

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON' },
    }, { status: 400 });
  }

  const id = body?.id ?? null;
  const method = String(body?.method || '');
  const params = body?.params || {};

  if (method === 'notifications/initialized') return new NextResponse(null, { status: 204 });
  if (method === 'ping') return NextResponse.json({ jsonrpc: '2.0', id, result: {} });

  if (method === 'initialize') {
    return NextResponse.json({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params.protocolVersion || '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      },
    });
  }

  if (method === 'tools/list') {
    return NextResponse.json({
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          {
            name: 'hermes_client_reply_claim',
            description: 'Claim one inbound Sierra Estates WhatsApp client message and return the trusted conversation context, client profile and currently eligible inventory. Returns a human handoff when data is insufficient.',
            inputSchema: {
              type: 'object',
              properties: { worker: { type: 'string', maxLength: 80 } },
              additionalProperties: false,
            },
          },
          {
            name: 'hermes_client_reply_complete',
            description: 'Submit a Hermes-authored client reply for server validation and dispatch, or hand the conversation to a human. Server enforces the claim token, outbound opt-out gate, eligible-unit allowlist, grounding, original WhatsApp line and no automatic retry after ambiguous delivery.',
            inputSchema: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                claimToken: { type: 'string', format: 'uuid' },
                action: { type: 'string', enum: ['send_reply', 'handoff'] },
                replyBody: { type: 'string', maxLength: 4000 },
                citedUnitIds: { type: 'array', items: { type: 'string' }, maxItems: 5 },
                note: { type: 'string', maxLength: 300 },
              },
              required: ['id', 'claimToken', 'action'],
              additionalProperties: false,
            },
          },
        ],
      },
    });
  }

  if (method === 'tools/call') {
    const name = String(params.name || '');
    const args = params.arguments || {};
    try {
      if (name === 'hermes_client_reply_claim') {
        if (args.worker !== undefined && (typeof args.worker !== 'string' || args.worker.length > 80)) {
          return NextResponse.json({
            jsonrpc: '2.0', id,
            error: { code: -32602, message: 'worker must be a string up to 80 characters' },
          });
        }
        const result = await claimNextHermesClientReply(args.worker || 'hermes-client-replies');
        return asToolResult(id, result);
      }

      if (name === 'hermes_client_reply_complete') {
        const validUuid = (value: unknown) =>
          typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
        if (!validUuid(args.id) || !validUuid(args.claimToken)
          || !['send_reply', 'handoff'].includes(args.action)
          || (args.replyBody !== undefined && (typeof args.replyBody !== 'string' || args.replyBody.length > 4000))
          || (args.note !== undefined && (typeof args.note !== 'string' || args.note.length > 300))
          || (args.citedUnitIds !== undefined && (!Array.isArray(args.citedUnitIds) || args.citedUnitIds.length > 5 || args.citedUnitIds.some((v: unknown) => typeof v !== 'string')))) {
          return NextResponse.json({
            jsonrpc: '2.0', id,
            error: { code: -32602, message: 'Invalid completion arguments' },
          });
        }
        const result = await completeHermesClientReply({
          id: args.id,
          claimToken: args.claimToken,
          action: args.action,
          replyBody: args.replyBody,
          citedUnitIds: args.citedUnitIds,
          note: args.note,
        });
        return asToolResult(id, result);
      }

      return NextResponse.json({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      });
    } catch (error) {
      return asToolResult(id, {
        ok: false,
        error: error instanceof Error ? error.message : 'tool_execution_failed',
      });
    }
  }

  return NextResponse.json({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  });
}

export async function DELETE(request: Request) {
  if (!authorised(request)) return authError();
  return new NextResponse(null, { status: 204 });
}
