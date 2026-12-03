import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const fullName = String(body.fullName || '').trim();
    const phone = String(body.phone || '').trim();
    if (!fullName || !phone) {
      return NextResponse.json(
        { success: false, error: 'Full name and phone are required.' },
        { status: 400 },
      );
    }
    const app = await insertRecord('applicants', {
      fullName,
      phone,
      email: String(body.email || ''),
      role: String(body.role || 'Senior Property Advisor'),
      yearsExp: String(body.yearsExp || '0'),
      linkedinUrl: String(body.linkedinUrl || ''),
      pitch: String(body.pitch || ''),
      stage: 'New',
    });
    return NextResponse.json({ success: true, applicant: app }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Application error' },
      { status: 500 },
    );
  }
}
