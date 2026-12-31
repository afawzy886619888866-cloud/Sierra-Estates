// ---------------------------------------------------------------------------
// Caching the property 404 (2026-12-30).
//
// `/property/[code]` is a dynamic page, so Next answers a missing code with
// `private, no-cache, no-store, must-revalidate` and Cloudflare marks it BYPASS.
// Measured 2026-12-30: six of eight codes from the published snapshot 404, and
// the storefront advertises 181 units against 73 that pass the publish gate, so
// roughly 108 dead links sit in the sitemap and in the map. Every crawler hit on
// one of them re-renders the page on the Worker for nothing.
//
// The live pages carry s-maxage=300 from next.config.ts. This gives the 404s a
// much shorter edge life so a code that becomes publishable starts working
// within a minute, and it is applied here rather than in next.config because a
// config header cannot override the header Next sets on its own not-found
// response - the generated handler has already decided by the time we see it.
//
// What this must never do, and the guards below enforce:
//   - never cache anything that is not a 404. A 503 here is a cold-start CPU
//     kill, and caching one would turn a moment into a minute.
//   - never cache a private view: a `?request=<token>` link or any response
//     that sets a cookie is left exactly as it came back.
//   - never cache an RSC or prefetch request, which carries its own router
//     state and is not the document.
// ---------------------------------------------------------------------------
const PROPERTY_PAGE = /^\/property\/[^/]+\/?$/;

export async function cachePropertyNotFound(request: Request, response: Response): Promise<Response> {
    if (response.status !== 404) return response;
    if (request.method !== "GET" && request.method !== "HEAD") return response;
    const url = new URL(request.url);
    if (!PROPERTY_PAGE.test(url.pathname)) return response;
    if (url.searchParams.has("request")) return response;
    if (request.headers.has("rsc") || request.headers.has("next-router-state-tree")) return response;
    if (response.headers.has("set-cookie")) return response;

    const headers = new Headers(response.headers);
    headers.set("cache-control", "public, max-age=0, s-maxage=60, stale-while-revalidate=60");
    return new Response(response.body, { status: 404, statusText: response.statusText, headers });
}
