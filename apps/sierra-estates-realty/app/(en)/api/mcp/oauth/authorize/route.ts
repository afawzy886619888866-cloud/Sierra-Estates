import { NextResponse } from 'next/server';
import { OAuthStore } from '@/lib/mcp/oauth-store';
import { requireStaffOrServiceKey } from '@/lib/server/route-guard';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  // This route is where a caller is authorized to hold a token, so the gate
  // comes before anything else. It used to sit inside the `response_type`
  // branch below, which meant it only ran on requests that were being refused
  // anyway, and the one path that mints a code - the `code` path - never
  // reached it. An anonymous caller could start the flow, choose `scope`, and
  // exchange the code at /token for a token that reaches the write and spend
  // tools. A staff session (a person signed in to the console in this
  // browser) or a service key (a machine) is what authorizes the flow.
  const denied = await requireStaffOrServiceKey(request);
  if (denied) return denied;

  const { searchParams } = new URL(request.url);

  const responseType = searchParams.get('response_type');
  const clientId = searchParams.get('client_id');
  const redirectUri = searchParams.get('redirect_uri');
  const codeChallenge = searchParams.get('code_challenge');
  const codeChallengeMethod = (searchParams.get('code_challenge_method') as 'S256' | 'plain') || 'S256';
  const scope = searchParams.get('scope') || 'mcp:read mcp:tools';
  const state = searchParams.get('state');

  // Validate response_type
  if (responseType !== 'code') {
    return NextResponse.json(
      { error: 'unsupported_response_type', error_description: 'Only response_type=code is supported' },
      { status: 400 },
    );
  }

  // Validate client
  if (!clientId) {
    return NextResponse.json(
      { error: 'invalid_request', error_description: 'client_id is required' },
      { status: 400 },
    );
  }

  let client = OAuthStore.getClient(clientId);
  if (!client) {
    // Auto-register client if standard trusted client or dynamic
    client = OAuthStore.registerClient({
      client_name: clientId,
      redirect_uris: redirectUri ? [redirectUri] : ['https://claude.ai/api/auth/callback'],
    });
  }

  // Validate redirect_uri
  const targetRedirectUri = redirectUri || client.redirect_uris[0] || 'https://claude.ai/api/auth/callback';

  // OAuth 2.1 mandates PKCE
  if (!codeChallenge) {
    return NextResponse.json(
      { error: 'invalid_request', error_description: 'code_challenge is required for PKCE' },
      { status: 400 },
    );
  }

  // Generate authorization code
  const authCode = OAuthStore.createAuthCode({
    clientId,
    redirectUri: targetRedirectUri,
    codeChallenge,
    codeChallengeMethod,
    scope,
  });

  // Construct redirect URL
  const redirectUrl = new URL(targetRedirectUri);
  redirectUrl.searchParams.set('code', authCode.code);
  if (state) {
    redirectUrl.searchParams.set('state', state);
  }

  return NextResponse.redirect(redirectUrl.toString(), 302);
}
