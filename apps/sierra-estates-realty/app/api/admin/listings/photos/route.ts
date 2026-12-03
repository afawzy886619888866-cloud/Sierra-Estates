import { NextRequest, NextResponse } from 'next/server';
import { listRecords, updateRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    const fd = await req.formData().catch(() => null);
    const code = String(fd?.get('code') || '');
    return NextResponse.json({
      success: true,
      code,
      urls: ['https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80'],
    });
  }

  const body = (await req.json().catch(() => ({}))) as { code?: string; urls?: string[] };
  const rows = await listRecords<Record<string, any>>('listings');
  const match = rows.find((r) => r.code === body.code || r.id === body.code);
  if (match?.id && Array.isArray(body.urls)) {
    await updateRecord('listings', String(match.id), {
      images: body.urls,
      img: body.urls[0] || match.img,
    });
  }
  return NextResponse.json({ success: true, code: body.code, urls: body.urls || [] });
}
