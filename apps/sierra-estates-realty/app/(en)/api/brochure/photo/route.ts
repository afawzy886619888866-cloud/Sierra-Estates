/**
 * /api/brochure/photo — brochure photos to Cloudflare R2.
 *
 * POST multipart: code, file
 *
 * Admin-only. This route writes to the media bucket, so it calls
 * verifyAdminRequest before reading the body: an unauthenticated caller never
 * gets to stream a 12 MB upload.
 *
 * R2 only. lib/media/r2-property-media.ts returns false when the binding is
 * absent and its docstring says callers fall back to Supabase Storage there;
 * this route must not. No binding means 503 and nothing written.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { putPropertyMediaObject } from '@/lib/media/r2-property-media';
import { propertyMediaPublicUrl } from '@/lib/media/property-media-url';
import { LIMITS } from '@/lib/brochure/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: 'multipart form expected' }, { status: 400 });
  }

  const file = form.get('file');
  const code = String(form.get('code') ?? 'draft');

  if (!file || typeof file === 'string') {
    return NextResponse.json({ ok: false, error: 'no file' }, { status: 400 });
  }

  const type = (file.type || '').split(';')[0].trim();
  if (!(LIMITS.types as readonly string[]).includes(type)) {
    return NextResponse.json({ ok: false, error: `unsupported type ${type}` }, { status: 415 });
  }
  if (file.size > LIMITS.maxBytes) {
    return NextResponse.json({ ok: false, error: 'too large' }, { status: 413 });
  }

  // Brochure photos end up in captions and on the site, so they must be publicly
  // readable. The host is the one property media already uses, resolved by
  // lib/media/property-media-url.ts (R2_PUBLIC_BASE_URL, then
  // PROPERTY_MEDIA_PUBLIC_BASE, then NEXT_PUBLIC_MEDIA_BASE_URL, then
  // https://media.sierra-estates.net). This route read `R2_PUBLIC_BASE`, a name
  // no other file in the repo sets, so in production it would have answered 503
  // to every upload - a new variable nobody was going to create.

  const clean = code.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) || 'draft';
  const ext = ((file.name || '').match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? 'jpg').toLowerCase();
  const rand = crypto.getRandomValues(new Uint8Array(6));
  const id = Array.from(rand, (b) => b.toString(16).padStart(2, '0')).join('');
  const key = `brochures/${clean}/${Date.now().toString(36)}-${id}.${ext}`;

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const written = await putPropertyMediaObject(key, bytes, type, 'public, max-age=31536000, immutable');

    if (!written) {
      return NextResponse.json(
        {
          ok: false,
          error: 'R2 binding unavailable. Brochure photos are R2-only by rule; nothing was written.',
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      ok: true,
      key,
      url: propertyMediaPublicUrl(key),
      bytes: file.size,
      storage: 'r2:PROPERTY_MEDIA',
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'upload failed' },
      { status: 502 }
    );
  }
}
