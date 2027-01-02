import { NextResponse } from 'next/server';
import { getOpenClawGatewayConfig } from '@/lib/server/openclaw';
import { requireStaffOrServiceKey } from '@/lib/server/route-guard';

export async function POST(req: Request) {
  // STAFF OR A SERVICE KEY (2027-01-02). This sends the caller's text to the
  // project's model gateway with the server's own token. Until now it did so
  // for anyone who asked, with no limit: an open proxy onto the project's AI
  // spend. No page calls it.
  const denied = await requireStaffOrServiceKey(req);
  if (denied) return denied;

  try {
    const { text } = await req.json();
    if (!text) return NextResponse.json({ error: 'Missing text' }, { status: 400 });

    const gateway = getOpenClawGatewayConfig();
    const systemPrompt = `Analyze this real estate listing. Extract as JSON:
    { "compound": "string", "beds": number, "price": number, "currency": "EGP"|"USD", "furnishing": "F"|"U"|"S"|"K", "type": "string", "building": "string", "unitNumber": "string", "features": ["string"] }`;

    const res = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json', 
        'Authorization': `Bearer ${gateway.token}` 
      },
      body: JSON.stringify({
        model: 'gemini-2.5-flash',
        messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: text }],
        temperature: 0
      })
    });

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("AI extraction failed.");

    const json = JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] || '{}');
    return NextResponse.json(json);
  } catch (err: any) {
    console.error("AI Analysis API error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
