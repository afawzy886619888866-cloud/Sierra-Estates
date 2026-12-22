import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { TOKEN_PATTERN, isSendArmed, setSendArmed, agentTokenStatus, saveAgentToken } from '@/lib/server/agent-token-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Admin session only. GET: is a token configured. POST { token }: save its hash. */
export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');
  return NextResponse.json({ success: true, ...(await agentTokenStatus()), sendArmed: await isSendArmed() });
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');
  const json = await req.json().catch(() => ({}));
  if (typeof json?.armMinutes === 'number') {
    const r = await setSendArmed(json.armMinutes).catch(() => null);
    return r ? NextResponse.json({ success: true, ...r }) : NextResponse.json({ success: false, error: 'Could not save' }, { status: 500 });
  }
  const token = typeof json?.token === 'string' ? json.token.trim() : '';
  if (!TOKEN_PATTERN.test(token)) {
    return NextResponse.json({ success: false, error: 'Token must be 32+ letters/digits.' }, { status: 400 });
  }
  try {
    await saveAgentToken(token);
  } catch (e: any) {
    return NextResponse.json({ success: false, error: `Could not save: ${e?.message || 'database error'}` }, { status: 500 });
  }
  return NextResponse.json({ success: true, message: 'Token saved (hash only).' });
}
