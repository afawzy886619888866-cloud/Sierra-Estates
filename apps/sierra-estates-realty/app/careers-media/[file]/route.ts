/**
 * Byte-range serving for the careers film.
 *
 * Every static asset on this Worker answers 200 with the whole file and no
 * `Accept-Ranges` (the generated OpenNext handler serves them itself), so a
 * phone had to download the film before the first frame and could not seek.
 * This route reads the file from the assets binding and answers the Range
 * header itself: 206 with `Content-Range`, or 200 with `Accept-Ranges` when no
 * range was asked for.
 *
 * It is deliberately narrow: two file names, one content type, no other path.
 * If the asset cannot be read at all, it redirects to the plain public URL so
 * the film still plays the way it did before, rather than 404ing.
 */
import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const ALLOWED = new Set(['careers-v.mp4', 'careers-h.mp4']);

function parseRange(header: string | null, total: number): { start: number; end: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;
  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : total - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start > end || start >= total) return null;
  return { start, end: Math.min(end, total - 1) };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ file: string }> },
): Promise<Response> {
  const { file } = await context.params;
  if (!ALLOWED.has(file)) return new Response('Not found', { status: 404 });

  const assetUrl = new URL(`/careers/${file}`, request.url).toString();

  let body: ArrayBuffer;
  let contentType = 'video/mp4';
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const cf = await getCloudflareContext({ async: true });
    const assets = (cf.env as { ASSETS?: { fetch(input: Request): Promise<Response> } }).ASSETS;
    if (!assets) return Response.redirect(assetUrl, 302);
    const upstream = await assets.fetch(new Request(assetUrl));
    if (!upstream.ok) return Response.redirect(assetUrl, 302);
    body = await upstream.arrayBuffer();
    contentType = upstream.headers.get('content-type') ?? contentType;
  } catch {
    // The film must play even if this path cannot read the asset.
    return Response.redirect(assetUrl, 302);
  }

  const total = body.byteLength;
  const headers = new Headers({
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=86400',
  });

  const span = parseRange(request.headers.get('range'), total);
  if (!span) {
    headers.set('content-length', String(total));
    return new Response(body, { status: 200, headers });
  }

  headers.set('content-range', `bytes ${span.start}-${span.end}/${total}`);
  headers.set('content-length', String(span.end - span.start + 1));
  return new Response(body.slice(span.start, span.end + 1), { status: 206, headers });
}

export const HEAD = GET;
