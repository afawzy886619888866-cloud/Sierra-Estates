import path from "node:path";
import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

// Packages that use Node.js native binaries — must never be bundled client-side
const SERVER_ONLY_PACKAGES = [
  '@grpc/grpc-js',
  '@opentelemetry/exporter-trace-otlp-grpc',
  '@opentelemetry/exporter-trace-otlp-http',
  '@opentelemetry/exporter-logs-otlp-http',
  '@opentelemetry/sdk-node',
  '@opentelemetry/sdk-logs',
  '@opentelemetry/sdk-trace',
  '@opentelemetry/instrumentation-http',
  '@opentelemetry/instrumentation-express',
];

const nextConfig: NextConfig = {
  // Required by @opennextjs/cloudflare: the Workers transform reads the
  // standalone server artifacts from .next/standalone.
  output: "standalone",
  // Local memory guard: cap dev-server RSS on 4GB boxes (verified live:
  // peak RSS 3.2GB without -> settled 2.3-2.7GB with the flag active).
  // Env-gated so production builds are unaffected.
  ...(process.env.SIERRA_MEMORY_OPTIMIZED_DEV === '1'
    ? { experimental: { webpackMemoryOptimizations: true } }
    : {}),
  // The build script chain runs `tsc --noEmit` (type-check) BEFORE `next
  // build`, so the in-build TypeScript re-check is fully redundant — and
  // can exceed the build worker's memory budget. Type safety is unchanged:
  // the standalone pass gates the same tsconfig and fails the build on errors.
  typescript: {
    ignoreBuildErrors: true,
  },
  // Pin the monorepo root so output file tracing for the Cloudflare Worker
  // resolves pnpm's
  // symlinked node_modules structure from the true workspace root instead
  // of inferring one from this app's subdirectory — mismatched from
  // turbopack.root below otherwise, which caused deployed middleware to
  // fail with "Cannot find module 'next/dist/build/adapter/setup-node-env.external'".
  outputFileTracingRoot: path.join(__dirname, '..', '..'),
  // Bundle the mirrored SQL migrations into the runtime applier
  // (prebuild copies repo supabase/migrations -> app supabase/migrations).
  outputFileTracingIncludes: {
    '/api/cron/apply-migrations': ['./supabase/migrations/*.sql'],
  },
  outputFileTracingExcludes: {
    '*': [
      '../../data/whatsapp-phone-import/**',
      '../../data/sierra-community-scraped-raw.json',
      '../../workflows/.state/**',
      '../../downloads_sheets/**',
      '../../exports/**',
      '../../scratch/**',
      '../../sierra-estates.worktrees/**',
      '../../.venv*/**',
      '../../.git/**',
      './public/cairo-plaza/**',
      './public/media/**',
    ],
  },
  transpilePackages: [
    '@sierra-estates/memory-engine',
    '@sierra-estates/agents',
    '@sierra-estates/agents-core',
    '@sierra-estates/db',
    '@sierra-estates/ui',
    '@sierra-estates/obsidian',
  ],
  generateBuildId: async () => {
    return process.env.GITHUB_SHA || 'sierra-estates-build';
  },

  // Legacy path: /dashboard used to serve the retired Houyez /client portal.
  // Redirect to home instead of rewriting to a route that no longer exists.
  // Preserve the legacy /old-landing redirect contract on Cloudflare.
  async redirects() {
    return [
      { source: '/dashboard', destination: '/', permanent: false },
      { source: '/old-landing', destination: '/', permanent: true },
      // Careers: one canonical page per language. The singular routes were
      // duplicates serving the same component; they are now permanent
      // redirects to the plural ones (owner order, 22 Dec 2026).
      { source: '/career', destination: '/careers', permanent: true },
      { source: '/ar/career', destination: '/ar/careers', permanent: true },
    ];
  },

  serverExternalPackages: [
    '@grpc/grpc-js',
    '@opentelemetry/exporter-trace-otlp-grpc',
    '@opentelemetry/sdk-node',
    'twilio',
  ],
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      { protocol: 'https', hostname: '**.googleusercontent.com' },
      { protocol: 'https', hostname: '**.supabase.co' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'picsum.photos' },
      { protocol: 'https', hostname: '**.picsum.photos' },
      { protocol: 'https', hostname: 'media.istockphoto.com' },
      // Our own R2 bucket on the media.sierra-estates.net custom domain (the
      // migrated copy of every listing photo). Without this the optimizer
      // answers 400 "url parameter is not allowed" for every R2 image.
      { protocol: 'https', hostname: 'media.sierra-estates.net' },
      // Sierra's own Property Finder listing photography (canonical image source)
      { protocol: 'https', hostname: 'static.shared.propertyfinder.eg' },
      { protocol: 'https', hostname: '**.propertyfinder.eg' },
    ],
  },
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return {
      beforeFiles: [
        // Route admin subdomain or admin-mode deployments to /admin
        ...(process.env.NEXT_PUBLIC_SITE_MODE === 'admin'
          ? [
              {
                source: '/',
                destination: '/admin',
              },
              {
                source: '/login',
                destination: '/admin/login',
              },
              {
                source: '/signin',
                destination: '/admin/login',
              },
            ]
          : [
              {
                source: '/',
                has: [{ type: 'host' as const, value: 'admin.sierra-estates.net' }],
                destination: '/admin',
              },
              {
                source: '/login',
                has: [{ type: 'host' as const, value: 'admin.sierra-estates.net' }],
                destination: '/admin/login',
              },
              {
                source: '/signin',
                has: [{ type: 'host' as const, value: 'admin.sierra-estates.net' }],
                destination: '/admin/login',
              },
            ]),

        // RFC 5785 rewrites: Map .well-known endpoints to /api/well-known for clean Cloudflare deployments
        {
          source: '/.well-known/oauth-authorization-server',
          destination: '/api/well-known/oauth-authorization-server',
        },
        {
          source: '/.well-known/oauth-protected-resource',
          destination: '/api/well-known/oauth-protected-resource',
        },
        {
          source: '/api/pf-feed.xml',
          destination: '/api/feeds/property-finder',
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Static asset directories below override this with immutable caching
          // so the latest Cloudflare response contract is preserved.
          { key: 'Cache-Control', value: 'no-cache, no-transform' },
        ],
      },
      {
        // WORKERS CACHE (2026-12-18). Workers Cache is consulted BEFORE the
        // Worker runs, is tiered by default, and collapses concurrent misses,
        // so a cached response costs no Worker execution at all. That is what
        // a cold isolate needs: the kills are `exceededCpu` during cold start,
        // before the request is handled (cpuTime 10, wallTime 13), so the only
        // durable fix is for the storefront's hot paths to not run the Worker.
        // Five minutes of edge freshness, browsers revalidate immediately.
        // Deploys are safe: the cache key includes the Worker version.
        source: '/properties',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' },
        ],
      },
      {
        source: '/',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' },
        ],
      },
      {
        // THE LISTING PAGES STOP RUNNING THE WORKER (2026-12-30). The 2026-12-28
        // block below took the 33 prerendered public routes off the catch-all
        // `no-cache, no-transform`, and left /property/[id] out because it is
        // dynamic: it reads searchParams and the row. So the pages that carry
        // the inventory were the ones still executing a Worker on every view,
        // while crawlers walked ~180 sitemap URLs. Measured on 30 Dec: 3 of 8
        // requests answered an empty-body 503 in under 120 ms, which is a
        // cold-start `exceededCpu` kill before the request is handled, not a
        // query timeout - the same failure the 2026-12-18 and 2026-12-28 blocks
        // record.
        //
        // Five minutes at the edge, browsers revalidate immediately, same values
        // as `/` and `/properties`. The cache key includes the Worker version, so
        // a deploy cannot serve a stale build, and it includes the query string,
        // so a `?request=<token>` view is its own entry rather than being served
        // to anyone else.
        source: '/property/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' },
        ],
      },
      {
        // The public inventory feed is read-only and page-bounded, so the edge
        // may hold a page briefly. Without this the global no-cache rule above
        // makes every crawler page a fresh database read.
        source: '/api/inventory/v2',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' },
        ],
      },
      {
        // THE LEGACY FEED NEEDS THE SAME RULE (2026-12-21). /api/inventory
        // serves the daily snapshot when it is called without a filter, so the
        // catch-all `no-cache, no-transform` above made it go out uncompressed
        // and unstored: measured on production, 440 KB per request with no
        // content-encoding, while /api/inventory/snapshot served the identical
        // bytes in 90 KB from the edge. No page calls this endpoint any more,
        // which is exactly why it should not be expensive if something starts
        // to. Same values as the paged feed, so a filtered read stays fresh
        // within five minutes at the edge and ten behind it.
        source: '/api/inventory',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' },
        ],
      },
      {
        // THE DAILY SNAPSHOT NEEDS ITS OWN RULE (2026-12-19). The catch-all
        // above sets `no-cache, no-transform` on every path, and config headers
        // override the ones serveSnapshot() sets. Two measured consequences on
        // sierra-estates.net: `no-transform` forbids Cloudflare's compression,
        // so the 13.1 MB body went out raw (transferSize 13,076,976 with
        // encodedBodySize === decodedBodySize, no content-encoding), and
        // `no-cache` kept Workers Cache from storing it (cf-cache-status
        // EXPIRED), so every visitor re-streamed 13.1 MB from KV through a
        // Worker. /api/inventory/v2, which has its own rule, compresses
        // 40,677 -> 7,868 bytes; the snapshot sent all 13 MB. On a phone that
        // is a minute of "0 results · still loading". Same values
        // serveSnapshot() already intends: the object changes once a day.
        source: '/api/inventory/snapshot',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=300, s-maxage=21600, stale-while-revalidate=86400' },
        ],
      },
      {
        source: '/(hero|cairo-plaza|maps|assets)/:all*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      // ---------------------------------------------------------------------
      // 2026-12-28: the rest of the storefront stops running the Worker (S41).
      // The 2026-12-18 block above fixed `/` and `/properties` and left the other
      // 33 prerendered public routes on the catch-all `no-cache, no-transform`, so
      // every visitor to them still started a Worker render. That is what a cold
      // isolate cannot survive on the Free plan: the kills are `exceededCpu` during
      // cold start (cpuTime 10, wallTime 13) and the cache key includes the Worker
      // version, so every deploy makes every route cold at once and a burst of
      // 500/503 follows for a few minutes. Measured on 28 Dec: 43 of 52 public
      // routes returned at least one non-200 across two deploys, and 0 of 52 once
      // the isolates were warm. None of these routes reads a cookie, a session or
      // an auth header on the server, so the edge may hold the shell; their data
      // arrives from client-side calls, which are not cached.
      // ---------------------------------------------------------------------
      {
        source: '/ai-engine',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/careers',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/employees',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/broker',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/masterplan',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/compounds',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/atlas',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/vision',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/pricing',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/banner-showcase',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/notebookllm',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/explore',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/ar/careers',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/ar/employees',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/ar/request',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/ar/add-request',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/request',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/add-request',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/list-property',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/viewing-feedback',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/upload-photos',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/add-listing',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/easy-listing',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/easy-listing/studio',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/client',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/todos',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/matches',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/price-index',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/net',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }],
      },
      {
        source: '/roi',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }],
      },
      {
        source: '/ai-check',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }],
      },
      {
        source: '/virtual-tour',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }],
      },
      {
        source: '/master-map',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }],
      },
      // 2026-12-28: the `/cairo-plaza/:all*` asset rule below also matches PAGE
      // routes, so every /cairo-plaza page was going out
      // `max-age=31536000, immutable` - a year of edge cache on a page that shows
      // unit availability, which can show a sold unit as available for a year.
      // That was a live defect, not a tuning choice. These two rules come after it,
      // so they win for the pages; the asset rule is untouched.
      {
        source: '/cairo-plaza',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }],
      },
      {
        source: '/cairo-plaza/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }],
      },
    ];
  },
  turbopack: {
    // Pin the monorepo root so Turbopack never infers a different checkout's
    // lockfile as the workspace root (breaks module resolution in git worktrees)
    root: path.join(__dirname, '..', '..'),
    resolveAlias: {
      '@grpc/grpc-js': './lib/stubs/empty.js',
      '@opentelemetry/exporter-trace-otlp-grpc': './lib/stubs/empty.js',
      '@opentelemetry/exporter-trace-otlp-http': './lib/stubs/empty.js',
      '@opentelemetry/exporter-logs-otlp-http': './lib/stubs/empty.js',
      '@opentelemetry/sdk-node': './lib/stubs/empty.js',
      '@opentelemetry/sdk-logs': './lib/stubs/empty.js',
      '@opentelemetry/sdk-trace': './lib/stubs/empty.js',
      '@opentelemetry/instrumentation-http': './lib/stubs/empty.js',
      '@opentelemetry/instrumentation-express': './lib/stubs/empty.js',
    }
  },
  webpack(config, { isServer }) {
    // BRAIN.md is generated at the repo root and imported as raw text by
    // lib/brain/index.ts. asset/source is built into webpack, so this needs no
    // loader dependency, and the test is pinned to that one filename so no
    // other markdown in the tree changes how it is bundled.
    config.module.rules.push({ test: /BRAIN\.md$/, type: 'asset/source' });
    if (!isServer) {
      // Stub all server-only packages to empty modules in the browser bundle
      SERVER_ONLY_PACKAGES.forEach(pkg => {
        config.resolve.alias[pkg] = false;
      });
    }
    return config;
  },
};

export default withWorkflow(nextConfig);
