import { cachePropertyNotFound } from '../lib/server/property-404-cache';

/** A stand-in for the generated handler's response. */
function notFound(headers: Record<string, string> = {}): Response {
    return new Response('<!doctype html><h1>404</h1>', {
        status: 404,
        headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
    });
}

const page = (code = 'NC-S-2222', query = '') => `https://sierra-estates.net/property/${code}${query}`;

describe('caching the property 404 (2026-12-30)', () => {
    it('gives a plain property 404 a short edge life and no client cache', async () => {
        const out = await cachePropertyNotFound(new Request(page()), notFound());
        expect(out.status).toBe(404);
        expect(out.headers.get('cache-control')).toBe(
            'public, max-age=0, s-maxage=60, stale-while-revalidate=60',
        );
        expect(await out.text()).toContain('404');
    });

    it('never caches a 503: a CPU kill is a moment, not a minute', async () => {
        const upstream = new Response('', { status: 503 });
        const out = await cachePropertyNotFound(new Request(page()), upstream);
        expect(out).toBe(upstream);
        expect(out.headers.get('cache-control')).toBeNull();
    });

    it('never caches a 200, which already carries s-maxage=300 from next.config', async () => {
        const upstream = new Response('ok', { status: 200 });
        const out = await cachePropertyNotFound(new Request(page('Shrouk223')), upstream);
        expect(out).toBe(upstream);
    });

    it('never caches a per-request token view', async () => {
        const upstream = notFound();
        const out = await cachePropertyNotFound(new Request(page('NC-S-2222', '?request=abc123')), upstream);
        expect(out).toBe(upstream);
    });

    it('never caches a response that sets a cookie', async () => {
        const upstream = notFound({ 'set-cookie': 'sb-session=xyz; Path=/; HttpOnly' });
        const out = await cachePropertyNotFound(new Request(page()), upstream);
        expect(out).toBe(upstream);
    });

    it('leaves an RSC or prefetch request alone', async () => {
        const rsc = new Request(page(), { headers: { rsc: '1' } });
        const upstream = notFound();
        expect(await cachePropertyNotFound(rsc, upstream)).toBe(upstream);
        const prefetch = new Request(page(), { headers: { 'next-router-state-tree': '%5B%22%22%5D' } });
        const second = notFound();
        expect(await cachePropertyNotFound(prefetch, second)).toBe(second);
    });

    it('touches nothing outside /property/', async () => {
        const upstream = notFound();
        const out = await cachePropertyNotFound(new Request('https://sierra-estates.net/properties'), upstream);
        expect(out).toBe(upstream);
        const nested = notFound();
        const deep = await cachePropertyNotFound(new Request('https://sierra-estates.net/property/a/b'), nested);
        expect(deep).toBe(nested);
    });

    it('leaves a non-GET alone', async () => {
        const upstream = notFound();
        const out = await cachePropertyNotFound(new Request(page(), { method: 'POST' }), upstream);
        expect(out).toBe(upstream);
    });
});
