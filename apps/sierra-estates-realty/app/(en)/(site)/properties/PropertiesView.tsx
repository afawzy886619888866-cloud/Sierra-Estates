'use client';

/**
 * /properties — the filter is the URL.
 *
 * Every control writes the query string and lets the server answer; the count
 * and the cards then come from one result object, so the number printed on the
 * page is the number of cards drawn, always. A filtered link can be sent to
 * someone on WhatsApp and it opens on the same list, with the units already in
 * the HTML.
 */

import React, { useCallback, useTransition, type CSSProperties } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';
import { isStockPhotoUrl } from '@/lib/site/luxury-images';
import {
  DEFAULT_SHOW,
  effectiveDealMode,
  filtersToQuery,
  hasAnyFilter,
  type PropertyFilters,
  type PropertyQueryResult,
  type SortKey,
} from '@/lib/inventory/properties-contract';
import type { InventoryUnit } from '@/lib/inventory/types';
import { listingDateLabels } from '@/lib/inventory/freshness';
import SourceRequest from './SourceRequest';
import '@/app/site-styles/available-units.css';
import '@/app/site-styles/properties-filter.css';
import '@/app/site-styles/properties-sheet.css';

const BEDS = [1, 2, 3, 4, 5];

function photoLinks(unit: InventoryUnit): string[] {
  return [
    ...new Set(
      [unit.img, ...(unit.images || [])].filter(
        (v): v is string => typeof v === 'string' && /^https:\/\//.test(v) && !isStockPhotoUrl(v) && !/placeholder|dummyimage/.test(v),
      ),
    ),
  ];
}

/** A UUID is an internal id, never a reference a client should read. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The reference printed on a card: the listing code, and nothing when there is none. */
function cardReference(unit: InventoryUnit): string | null {
  const code = (unit.code || '').trim();
  if (code && !UUID_RE.test(code)) return code;
  return null;
}

function priceText(unit: InventoryUnit, isAr: boolean): string {
  if (!unit.price || unit.price <= 0) return isAr ? 'السعر عند الطلب' : 'Price on request';
  const value = unit.price.toLocaleString(isAr ? 'ar-EG' : 'en-US');
  const currency = unit.priceCurrency || 'EGP';
  // The same deal the filter matched on: a rent must not print as a sale price.
  return effectiveDealMode(unit) === 'rent'
    ? `${value} ${currency} / ${isAr ? 'شهر' : 'mo'}`
    : `${value} ${currency}`;
}

function Card({ unit, isAr, unitBasePath }: { unit: InventoryUnit; isAr: boolean; unitBasePath: string }) {
  const photo = photoLinks(unit)[0];
  // THE DATE ON THE CARD (2027-01-02). The unit page has printed it since
  // 2026-12-25 and the card did not, so a visitor could not tell a listing put
  // up last week from one put up in September until they opened it. Both now
  // come from listingDateLabels, the one helper that owns the wording and the
  // format: "Listed 11 Dec 2026" / "أُضيفت ١١ ديسمبر ٢٠٢٦", with the checked
  // date beside it only when a person actually confirmed the unit. Two
  // phrasings for one fact is how the card and its own page start disagreeing.
  const dateLabels = listingDateLabels(
    { publishedAt: unit.listedAt, reconfirmedAt: unit.reconfirmedAt },
    isAr ? 'ar' : 'en',
  );
  const dateLine = [dateLabels.listed, dateLabels.checked].filter(Boolean).join(' · ');
  return (
    <article className="au-card">
      <div className="au-photo">
        {photo ? (
          <Link href={`${unitBasePath}/${encodeURIComponent(unit.id)}`} aria-label={isAr ? 'تفاصيل الوحدة' : 'Property details'}>
            <Image src={photo} alt={`${unit.propertyType || ''} · ${unit.compound || unit.location}`} fill sizes="(max-width: 600px) 100vw, (max-width: 1000px) 50vw, 33vw" unoptimized />
          </Link>
        ) : (
          <div className="au-no-photo">
            <span aria-hidden="true">▧</span>
            <b>{isAr ? 'صور الوحدة غير متاحة حالياً' : 'Unit photos not available yet'}</b>
            <small>{isAr ? 'لا نستخدم صور وحدات أخرى' : 'No substitute property photos'}</small>
          </div>
        )}
        <span className="au-deal">{effectiveDealMode(unit) === 'rent' ? (isAr ? 'للإيجار' : 'For rent') : (isAr ? 'للبيع' : 'For sale')}</span>
      </div>
      <div className="au-card-body">
        <p className="au-price">{priceText(unit, isAr)}</p>
        <h3>
          <Link href={`${unitBasePath}/${encodeURIComponent(unit.id)}`}>{unit.compound || unit.location}</Link>
        </h3>
        <p className="au-type">{unit.propertyType || (isAr ? 'النوع عند الطلب' : 'Type on request')}</p>
        <div className="au-specs">
          {unit.beds ? <span>{unit.beds} {isAr ? 'غرف' : 'beds'}</span> : null}
          {unit.area ? <span>{unit.area.toLocaleString(isAr ? 'ar-EG' : 'en-US')} m²</span> : null}
          {!unit.beds && !unit.area ? <span>{isAr ? 'المواصفات عند الطلب' : 'Specs on request'}</span> : null}
        </div>
        {/* Below the specs, above the code and the Details link, which is where
            Property Finder and Bayut put theirs. Styled inline for the same
            reason the pager is: this lane does not edit the sheet, so the line
            carries its own look rather than a class nobody styles. It inherits
            the page's direction, so the Arabic line reads right to left with
            the Arabic-Indic digits the helper already formats. */}
        {dateLine ? (
          <p className="au-date" style={{ fontSize: 12, color: 'var(--muted)', margin: '8px 0 0' }}>
            {dateLine}
          </p>
        ) : null}
        <div className="au-card-bottom">
          {cardReference(unit) ? <span title={cardReference(unit) as string}>{cardReference(unit)}</span> : <span />}
          <Link href={`${unitBasePath}/${encodeURIComponent(unit.id)}`}>{isAr ? 'التفاصيل ↗' : 'Details ↗'}</Link>
        </div>
      </div>
    </article>
  );
}

/**
 * The pager's own look, inline on purpose: this lane may not touch a CSS file,
 * so the controls carry their styling with them rather than editing the sheet.
 */
const pagerStep: CSSProperties = {
  display: 'inline-block',
  padding: '10px 16px',
  border: '1px solid currentColor',
  borderRadius: 8,
  textDecoration: 'none',
  whiteSpace: 'nowrap',
};

export default function PropertiesView({
  result,
  basePath = '/properties',
  unitBasePath = '/property',
}: {
  result: PropertyQueryResult;
  /**
   * The route this view is mounted on. /ar/properties renders the same component
   * as /properties, and every link it builds has to stay on the route the reader
   * is already on: a "next page" that drops the /ar prefix sends an Arabic
   * reader to the English site, and so does changing a filter (2026-12-31).
   */
  basePath?: string;
  /**
   * Where a unit card points. The Arabic tree renders this same view, and until
   * 2026-12-31 every card there linked to the English /property/<id>: an Arabic
   * visitor browsed in Arabic and finished in English, which is the step where a
   * client either asks about a unit or leaves.
   */
  unitBasePath?: string;
}) {
  const { isAr } = useSite();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const f = result.filters;

  const push = useCallback(
    (next: PropertyFilters) => {
      const query = filtersToQuery(next);
      startTransition(() => {
        router.replace(query ? `${basePath}?${query}` : basePath, { scroll: false });
      });
    },
    [router, basePath],
  );

  const set = useCallback(
    (patch: Partial<PropertyFilters>) => {
      // Changing anything except paging resets paging: a new filter with the old
      // "show 96" would draw a longer list than the visitor asked for.
      // Changing anything except paging resets paging: a new filter with the old
      // "show 96" would draw a longer list than the visitor asked for, and a new
      // filter with the old "page 4" would open on page 4 of a result that may
      // only have two. Paging keeps the rest of the filter untouched.
      const paging = 'show' in patch || 'page' in patch;
      push({ ...f, ...(paging ? {} : { show: DEFAULT_SHOW, page: 1 }), ...patch });
    },
    [f, push],
  );

  // Paging is the server's: with the sheet rows the catalogue is ~13,300 units,
  // so the result carries only the units this page draws and "show more" is
  // another URL the server answers.
  const drawn = result.units;
  // A page step is a URL, not a state change: page 2 of a filtered list has to
  // open the same way for whoever the link is sent to, and has to work before
  // any JavaScript runs. Every step keeps the whole filter set, because it is
  // built from the filters the visitor is looking at.
  const hrefFor = (patch: Partial<PropertyFilters>) => {
    const query = filtersToQuery({ ...f, ...patch });
    return query ? `${basePath}?${query}` : basePath;
  };
  const filtered = hasAnyFilter(f);

  if (!result.ok) {
    return (
      <div className="pfx-error" role="alert">
        <p>
          {isAr
            ? 'مقدرناش نقرأ كتالوج الوحدات دلوقتي، فمفيش نتائج نعرضها. جرّب تحديث الصفحة أو كلّمنا على واتساب.'
            : 'We could not read the property catalogue just now, so there is nothing to show. Refresh the page, or message us on WhatsApp.'}
        </p>
      </div>
    );
  }

  return (
    <main className="pfx-main">
      <header className="pfx-head">
        <p className="pfx-eyebrow">SIERRA ESTATES · FIFTH SETTLEMENT</p>
        <h1>{isAr ? 'مكانك الجاي، بصورة أوضح.' : 'Your next address. A clearer view.'}</h1>
        <p className="pfx-sub">
          {isAr
            ? 'بيع وإيجار من الكتالوج المنشور. الفلتر كله في الرابط: ابعت اللينك لحد يفتح على نفس النتائج.'
            : 'Rent and resale from the published catalogue. The whole filter lives in the URL: send the link and it opens on the same results.'}
        </p>
      </header>

      <section className="pfx-controls" aria-label={isAr ? 'فلتر الوحدات' : 'Filter properties'}>
        <div className="pfx-row">
          <div className="pfx-seg" role="group" aria-label={isAr ? 'نوع العرض' : 'Looking to'}>
            {(['all', 'sale', 'rent'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`pfx-seg-btn${f.mode === m ? ' on' : ''}`}
                aria-pressed={f.mode === m}
                onClick={() => set({ mode: m })}
              >
                {m === 'all' ? (isAr ? 'الكل' : 'All') : m === 'sale' ? (isAr ? 'شراء' : 'Buy') : isAr ? 'إيجار' : 'Rent'}
              </button>
            ))}
          </div>

          <label className="pfx-field">
            <span>{isAr ? 'أقل سعر' : 'Min price'}</span>
            <input
              inputMode="numeric"
              dir="ltr"
              defaultValue={f.priceMin ?? ''}
              placeholder={result.facets.priceBounds ? String(result.facets.priceBounds.min) : '0'}
              onBlur={(e) => {
                const v = Number(e.target.value.replace(/[^0-9]/g, '')) || null;
                if (v !== f.priceMin) set({ priceMin: v });
              }}
            />
          </label>
          <label className="pfx-field">
            <span>{isAr ? 'أعلى سعر' : 'Max price'}</span>
            <input
              inputMode="numeric"
              dir="ltr"
              defaultValue={f.priceMax ?? ''}
              placeholder={result.facets.priceBounds ? String(result.facets.priceBounds.max) : '—'}
              onBlur={(e) => {
                const v = Number(e.target.value.replace(/[^0-9]/g, '')) || null;
                if (v !== f.priceMax) set({ priceMax: v });
              }}
            />
          </label>
        </div>

        <div className="pfx-row">
          <span className="pfx-label">{isAr ? 'غرف' : 'Beds'}</span>
          <div className="pfx-chips">
            {BEDS.map((b) => {
              const count = result.facets.beds.find((x) => x.value === String(b))?.count ?? 0;
              return (
                <button
                  key={b}
                  type="button"
                  className={`pfx-chip${f.beds === b ? ' on' : ''}${count === 0 ? ' dim' : ''}`}
                  aria-pressed={f.beds === b}
                  onClick={() => set({ beds: f.beds === b ? null : b })}
                >
                  {b === 5 ? (isAr ? '٥+' : '5+') : b}
                  <small>{count.toLocaleString(isAr ? 'ar-EG' : 'en-US')}</small>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pfx-row">
          <label className="pfx-field">
            <span>{isAr ? 'أقل مساحة (م²)' : 'Min area (m²)'}</span>
            <input
              inputMode="numeric"
              dir="ltr"
              defaultValue={f.areaMin ?? ''}
              placeholder={result.facets.areaBounds ? String(result.facets.areaBounds.min) : '0'}
              onBlur={(e) => {
                const v = Number(e.target.value.replace(/[^0-9]/g, '')) || null;
                if (v !== f.areaMin) set({ areaMin: v });
              }}
            />
          </label>
          <label className="pfx-field">
            <span>{isAr ? 'أكبر مساحة (م²)' : 'Max area (m²)'}</span>
            <input
              inputMode="numeric"
              dir="ltr"
              defaultValue={f.areaMax ?? ''}
              placeholder={result.facets.areaBounds ? String(result.facets.areaBounds.max) : '—'}
              onBlur={(e) => {
                const v = Number(e.target.value.replace(/[^0-9]/g, '')) || null;
                if (v !== f.areaMax) set({ areaMax: v });
              }}
            />
          </label>
        </div>

        <div className="pfx-row pfx-row-selects">
          {result.facets.compounds.length > 0 && (
            <label className="pfx-field">
              <span>{isAr ? 'الكمبوند' : 'Compound'}</span>
              <select value={f.compound ?? ''} onChange={(e) => set({ compound: e.target.value || null })}>
                <option value="">{isAr ? 'كل الكمبوندات' : 'All compounds'}</option>
                {result.facets.compounds.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.value} ({c.count})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="pfx-field">
            <span>{isAr ? 'نوع العقار' : 'Property type'}</span>
            <select value={f.type ?? ''} onChange={(e) => set({ type: e.target.value || null })}>
              <option value="">{isAr ? 'كل الأنواع' : 'All types'}</option>
              {result.facets.types.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.value} ({t.count})
                </option>
              ))}
            </select>
          </label>
          <label className="pfx-field">
            <span>{isAr ? 'التشطيب' : 'Finishing'}</span>
            <select value={f.finishing ?? ''} onChange={(e) => set({ finishing: e.target.value || null })}>
              <option value="">{isAr ? 'أي تشطيب' : 'Any finishing'}</option>
              {result.facets.finishing.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.value} ({t.count})
                </option>
              ))}
            </select>
          </label>
          <label className="pfx-field">
            <span>{isAr ? 'الفرش' : 'Furnishing'}</span>
            <select value={f.furnished ?? ''} onChange={(e) => set({ furnished: e.target.value || null })}>
              <option value="">{isAr ? 'أي حالة' : 'Any'}</option>
              {result.facets.furnished.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.value} ({t.count})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="pfx-row pfx-row-end">
          <label className="pfx-toggle">
            <input type="checkbox" checked={f.photosOnly} onChange={(e) => set({ photosOnly: e.target.checked })} />
            {isAr ? 'بصور فقط' : 'With photos only'}
          </label>
          <label className="pfx-field pfx-field-inline">
            <span>{isAr ? 'ترتيب' : 'Sort'}</span>
            <select value={f.sort} onChange={(e) => set({ sort: e.target.value as SortKey })}>
              <option value="newest">{isAr ? 'الأحدث' : 'Newest'}</option>
              <option value="price-asc">{isAr ? 'الأرخص أولًا' : 'Price: low to high'}</option>
              <option value="price-desc">{isAr ? 'الأغلى أولًا' : 'Price: high to low'}</option>
              <option value="area-desc">{isAr ? 'الأكبر مساحة' : 'Largest area'}</option>
            </select>
          </label>
          {filtered && (
            <button type="button" className="pfx-clear" onClick={() => push({ ...f, mode: 'all', priceMin: null, priceMax: null, beds: null, areaMin: null, areaMax: null, compound: null, type: null, finishing: null, furnished: null, photosOnly: false, show: DEFAULT_SHOW, page: 1 })}>
              <RotateCcw aria-hidden style={{ width: 13, height: 13 }} />
              {isAr ? 'مسح الفلتر' : 'Clear filters'}
            </button>
          )}
        </div>

        {result.reclassified > 0 && (
        <p className="pfx-note">
          {isAr
            ? `${result.reclassified.toLocaleString('ar-EG')} وحدة مسجلة "بيع" وسعرها في نطاق الإيجار، فبنحسبها إيجار.`
            : `${result.reclassified.toLocaleString('en-US')} units are labelled for sale at a rent-scale price, so they are counted as rent.`}
        </p>
      )}

      {Array.from(new Set(result.unavailable.map((key) => (key === 'compound' ? 'compound' : 'records')))).map((kind) => (
        <p className="pfx-note" key={kind}>
          <SlidersHorizontal aria-hidden style={{ width: 12, height: 12 }} />
          {kind === 'compound'
            ? isAr
              ? 'فلتر الكمبوند مش معروض دلوقتي: قايمة الكمبوندات مش متقرية من الداتابيز. مش بنعرض اختيار مش هيفلتر حاجة.'
              : 'The compound filter is not offered right now: the compounds catalogue could not be read. No control that cannot actually filter.'
            : isAr
              ? 'فلتر التسليم (جاهز / تحت الإنشاء) وخطط التقسيط مش معروضين، لأن بيانات الوحدات المنشورة مش بتشيلهم. مش بنعرض اختيار مش هيفلتر حاجة.'
              : 'Delivery (ready / off-plan) and payment plans are not offered, because the published unit records do not carry them. No control that cannot actually filter.'}
        </p>
      ))}
      </section>

      <div className="au-results" aria-live="polite">
        <h2>{isAr ? 'الوحدات المتاحة' : 'Available properties'}</h2>
        <p>
          <strong data-testid="result-count">{result.total.toLocaleString(isAr ? 'ar-EG' : 'en-US')}</strong>{' '}
          {isAr ? 'نتيجة' : result.total === 1 ? 'result' : 'results'}
          {filtered ? (isAr ? ' بعد الفلتر' : ' after filtering') : ''} ·{' '}
          {isAr ? `من ${result.catalogue.toLocaleString('ar-EG')} وحدة منشورة` : `of ${result.catalogue.toLocaleString('en-US')} published`}
          {result.total > drawn.length
            ? isAr
              ? ` · بنعرض ${drawn.length.toLocaleString('ar-EG')} · صفحة ${result.page.toLocaleString('ar-EG')} من ${result.pageCount.toLocaleString('ar-EG')}`
              : ` · showing ${drawn.length.toLocaleString('en-US')} · page ${result.page.toLocaleString('en-US')} of ${result.pageCount.toLocaleString('en-US')}`
            : ''}
          {pending ? (isAr ? ' · بنحدّث…' : ' · updating…') : ''}
        </p>
      </div>

      <p className="au-legend">
        <span>
          <i className="au-legend-mark au-legend-card" aria-hidden />
          {isAr
            ? `${result.catalogueWithPhotos.toLocaleString('ar-EG')} وحدة بصور · بتتعرض كارت`
            : `${result.catalogueWithPhotos.toLocaleString('en-US')} with photos · a card each`}
        </span>
        {/* The photo-less sheet rows used to be listed here as a second
            population. The owner ruled on 2026-12-31 that they are never public,
            so the legend describes one list: the photographed catalogue. */}
      </p>

      {!result.sheetRead && (
        <p className="pfx-note">
          {isAr
            ? 'قايمة الوحدات اللي من غير صور مش متقرية دلوقتي، فالصفحة بتعرض اللي بصور بس. مش بنقول إن مفيش وحدات بدون صور.'
            : 'The photo-less part of the catalogue could not be read just now, so this page shows the photographed units only. That is not the same as there being none.'}
        </p>
      )}

      {pending && (
        <p className="pfx-pending" role="status">
          <Loader2 aria-hidden style={{ width: 14, height: 14 }} className="pfx-spin" />
          {isAr ? 'بنطبّق الفلتر…' : 'Applying the filter…'}
        </p>
      )}

      {drawn.length === 0 ? (
        <p className="au-status">
          {isAr ? 'مفيش وحدات مطابقة للفلتر ده. جرّب توسّع السعر أو الغرف.' : 'No properties match this filter. Try widening the price or the bedrooms.'}
        </p>
      ) : (
        <div className="au-grid">
          {drawn.map((unit) => (
            <Card key={unit.id} unit={unit} isAr={isAr} unitBasePath={unitBasePath} />
          ))}
        </div>
      )}

      {result.pageCount > 1 && (
        <nav
          aria-label={isAr ? 'التنقل بين الصفحات' : 'Pages'}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            margin: '20px 0',
            flexWrap: 'wrap',
          }}
        >
          {result.page > 1 ? (
            <a
              href={hrefFor({ page: result.page - 1 })}
              rel="prev"
              style={pagerStep}
            >
              {isAr ? 'الصفحة السابقة' : 'Previous'}
            </a>
          ) : (
            <span aria-hidden style={{ ...pagerStep, opacity: 0.35 }}>
              {isAr ? 'الصفحة السابقة' : 'Previous'}
            </span>
          )}

          <span data-testid="page-count">
            {isAr
              ? `صفحة ${result.page.toLocaleString('ar-EG')} من ${result.pageCount.toLocaleString('ar-EG')}`
              : `Page ${result.page.toLocaleString('en-US')} of ${result.pageCount.toLocaleString('en-US')}`}
          </span>

          {result.page < result.pageCount ? (
            <a
              href={hrefFor({ page: result.page + 1 })}
              rel="next"
              style={pagerStep}
            >
              {isAr ? 'الصفحة التالية' : 'Next'}
            </a>
          ) : (
            <span aria-hidden style={{ ...pagerStep, opacity: 0.35 }}>
              {isAr ? 'الصفحة التالية' : 'Next'}
            </span>
          )}
        </nav>
      )}

      <SourceRequest isAr={isAr} mode={f.mode} />

      <p className="au-data-note">
        {isAr
          ? 'الصور مرفقة بالسجلات ومش تأكيد مستقل لحالة الوحدة الحالية. أكد الصور والتوافر مع المستشار قبل القرار.'
          : 'Photos are attached to listing records, not an independent confirmation of current condition. Confirm photos and availability with an advisor before deciding.'}
      </p>
    </main>
  );
}
