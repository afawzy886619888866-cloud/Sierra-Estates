/**
 * /admin/manifest.webmanifest — the install identity of the admin console.
 *
 * Served from the admin domain on purpose. He installs this on the machine he
 * works on, and the install has to land on a URL where his session already
 * lives: a private link (the old files.instinct.com screen) loses the session,
 * which is exactly the problem this replaces.
 *
 * WHY NOT public/manifest.json
 *   That file exists and describes the CLIENT portal (start_url "/", name
 *   "Luxury PropTech Intelligence"). Installing the admin console from it would
 *   open the public site in a standalone window. Two surfaces, two identities.
 *
 * scope "/admin/" keeps the installed app inside the console: a link to the
 * public site opens in the browser instead of hijacking the app window.
 */
import { NextResponse } from 'next/server';

export const dynamic = 'force-static';

export function GET() {
  const manifest = {
    id: '/admin/focus',
    name: 'Sierra Estates · مستني منك',
    short_name: 'مستني منك',
    description: 'اللي مستني منك دلوقتي، وتنبيه بيفضل يفتكرك لو نسيت.',
    start_url: '/admin/focus',
    scope: '/admin/',
    display: 'standalone',
    display_override: ['standalone', 'minimal-ui'],
    background_color: '#0a0f1d',
    theme_color: '#0a0f1d',
    orientation: 'any',
    dir: 'rtl',
    lang: 'ar',
    categories: ['productivity', 'business'],
    icons: [
      { src: '/assets/logo-mark.png', sizes: 'any', type: 'image/png', purpose: 'any' },
      { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'maskable' },
      { src: '/favicon.ico', sizes: '64x64 32x32 24x24 16x16', type: 'image/x-icon' },
    ],
  };

  return NextResponse.json(manifest, {
    headers: {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'public, max-age=300',
    },
  });
}
