import type { Metadata } from 'next';
import Link from 'next/link';
import SiteShell from '@/components/site/SiteShell';
import { requestByToken } from '@/lib/inventory/photo-requests';
import { clientView } from '@/lib/inventory/photo-request-state';
import { parsePropertyFilters, queryProperties } from '@/lib/server/properties-query';
import '@/app/site-styles/properties-filter.css';
import '@/app/site-styles/properties-sheet.css';

/**
 * /request/<token> — THE CLIENT LEARNS THE ANSWER.
 *
 * Owner rule, 2026-12-26 (chat 259326370): "If it is available, the photos come
 * back and the unit is confirmed. If it is not available, the client is told
 * plainly that this unit is not available."
 *
 * The token is the client's way back in without an account: it is the only key
 * to this page, it carries no name, no phone and no other client's request, and
 * it is not guessable. A request that got no reply says so in its own words and
 * offers other units meanwhile; it is never dressed as an answer.
 */

export const metadata: Metadata = {
  title: 'طلب صور وحدة · Sierra Estates',
  robots: { index: false, follow: false },
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const isAr = (Array.isArray(query.lang) ? query.lang[0] : query.lang) === 'ar';
  const request = await requestByToken(token);

  if (!request) {
    return (
      <SiteShell active="properties">
        <main className="pfx-main">
          <header className="pfx-head">
            <p className="pfx-eyebrow">SIERRA ESTATES</p>
            <h1>{isAr ? 'الطلب ده مش موجود' : 'We cannot find this request'}</h1>
            <p className="pfx-sub">
              {isAr
                ? 'اللينك ده مش معروف عندنا. لو طلبت صور وحدة، ابعت الطلب تاني من صفحة الوحدات.'
                : 'This link is not one of ours. If you asked for a unit’s photos, ask again from the properties page.'}
            </p>
            <p>
              <Link href="/properties">{isAr ? 'الوحدات المتاحة' : 'Available properties'}</Link>
            </p>
          </header>
        </main>
      </SiteShell>
    );
  }

  const view = clientView(request.state, isAr);

  // Alternatives come from the same compound and the same rule the browse page
  // uses: units that are available now, publish-gated, with a real photo. Only
  // when the state says to offer them — never on a request that is still open.
  let alternatives: Array<{ id: string; code: string | null; compound: string | null; price: number; currency: string | null; area: number | null }> = [];
  if (view.offerAlternatives && request.compound) {
    const filters = { ...parsePropertyFilters({ compound: request.compound, photos: '1' }), show: 3 };
    const result = await queryProperties(filters);
    alternatives = result.ok
      ? result.units.slice(0, 3).map((u) => ({
          id: u.id,
          code: u.code,
          compound: u.compound ?? u.location ?? null,
          price: u.price,
          currency: u.priceCurrency ?? null,
          area: u.area ?? null,
        }))
      : [];
  }

  const tone = view.tone === 'good' ? '#1a7f37' : view.tone === 'bad' ? '#b3261e' : '#8a6a12';

  return (
    <SiteShell active="properties">
      <main className="pfx-main">
        <header className="pfx-head">
          <p className="pfx-eyebrow">SIERRA ESTATES · {isAr ? 'طلب صور' : 'PHOTO REQUEST'}</p>
          <h1>{view.headline}</h1>
          <p className="pfx-sub">
            {isAr ? 'الوحدة' : 'Unit'} <b dir="ltr">{request.unit_code}</b>
            {request.compound ? ` · ${request.compound}` : ''}
          </p>
        </header>

        <section
          aria-live="polite"
          style={{ border: `1px solid ${tone}`, borderInlineStartWidth: 4, borderRadius: 10, padding: '18px 20px', margin: '0 0 24px' }}
        >
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.7 }}>{view.body}</p>
          {request.state === 'answered_available' ? (
            <p style={{ margin: '12px 0 0' }}>
              <Link href={`/property/${encodeURIComponent(request.unit_id || request.unit_code)}`}>
                {isAr ? 'شوف الوحدة بصورها ↗' : 'See the unit with its photos ↗'}
              </Link>
            </p>
          ) : null}
        </section>

        {alternatives.length > 0 ? (
          <section>
            <h2 style={{ fontSize: 18, margin: '0 0 12px' }}>
              {isAr ? `وحدات تانية في ${request.compound}` : `Other units in ${request.compound}`}
            </h2>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 10 }}>
              {alternatives.map((unit) => (
                <li key={unit.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px 14px' }}>
                  <Link href={`/property/${encodeURIComponent(unit.id)}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
                    <span dir="ltr">{unit.code ?? unit.id}</span>
                    <span>{unit.compound ?? ''}</span>
                    <span>
                      {unit.price > 0 ? `${unit.price.toLocaleString(isAr ? 'ar-EG' : 'en-US')} ${unit.currency ?? 'EGP'}` : isAr ? 'السعر عند الطلب' : 'Price on request'}
                    </span>
                    <span>{unit.area ? `${unit.area.toLocaleString(isAr ? 'ar-EG' : 'en-US')} m²` : ''}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <p className="pfx-note" style={{ marginTop: 24 }}>
          {isAr
            ? 'اللينك ده خاص بيك، تقدر ترجع له في أي وقت تشوف آخر حالة للطلب.'
            : 'This link is yours. Come back to it any time to see where the request stands.'}
        </p>
      </main>
    </SiteShell>
  );
}
