import { redirect } from 'next/navigation';

/**
 * /admin/brochure-studio — a clean URL for the studio.
 *
 * The studio itself is a static page (no React state, no build step) served from
 * public/admin/brochure-studio/. This page exists so the console URL is
 * /admin/brochure-studio and so the click goes through whatever gates /admin
 * pages in proxy.ts.
 *
 * The static shell holds no data: the sheet id, the sheet rows, the owner
 * columns and the bucket all live behind the three guarded API routes.
 */
export default function Page() {
  redirect('/admin/brochure-studio/index.html');
}
