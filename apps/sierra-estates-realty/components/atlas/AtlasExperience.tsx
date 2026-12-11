'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type { AtlasView, AtlasPin } from '@/lib/atlas/merge';
import '@/app/site-styles/atlas.css';

const AtlasMap = dynamic(() => import('./AtlasMap'), {
  ssr: false,
  loading: () => <div className="atlas-map-loading">تحميل الخريطة…</div>,
});

const CONFIDENCE_LABEL: Record<string, { ar: string; en: string }> = {
  high: { ar: 'إحداثيات جوجل ماب', en: 'Google Maps pin' },
  medium: { ar: 'إحداثيات جوجل (شارع)', en: 'Google street pin' },
  low: { ar: 'إحداثيات جوجل — قابلة للتعديل', en: 'Google pin, may move' },
  estimated: { ar: 'تقديرية — في انتظار الموقع', en: 'Estimated, awaiting pin' },
};

const money = (n: number) =>
  n > 0 ? `${Math.round(n).toLocaleString('en-US')} ج.م` : '—';

export default function AtlasExperience({ view }: { view: AtlasView }) {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [stage, setStage] = useState<'poster' | 'map'>('poster');
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(12);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('stage') === 'map') setStage('map');
    if (params.get('theme') === 'dark') setTheme('dark');
  }, []);

  // Owner's display order (11 Dec 2026): owners with available units first,
  // then premium brokers, then the rest, and only then the compounds with no
  // available stock. Everything stays in the list.
  const ordered = useMemo(
    () =>
      [...view.pins].sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        if (a.tiers[1] !== b.tiers[1]) return b.tiers[1] - a.tiers[1];
        if (a.units !== b.units) return b.units - a.units;
        return a.nameEn.localeCompare(b.nameEn);
      }),
    [view.pins]
  );
  const withStock = ordered;

  // Open on a real compound rather than the city-wide "New Cairo" bucket, so
  // the first thing the panel says is about a place, not an aggregate.
  const isCityBucket = (p: AtlasPin) => /^new cairo/i.test(p.nameEn);
  const defaultCode =
    withStock.find((p) => !isCityBucket(p))?.code || withStock[0]?.code || view.pins[0]?.code || null;
  const activeCode = hovered || selected || defaultCode;
  const active: AtlasPin | null = view.pins.find((p) => p.code === activeCode) || null;
  const activeZone = active ? view.zones.find((z) => z.nameEn === active.zoneEn) || null : null;

  return (
    <div className={`atlas-root atlas-root--${theme}`}>
      {stage === 'poster' ? (
        <section className="atlas-poster">
          <header className="atlas-poster__head">
            <p className="atlas-kicker">Sierra Estates · Master Registry</p>
            <h1>أطلس القاهرة الجديدة</h1>
            <p className="atlas-poster__sub">New Cairo &amp; Eastern Expansions</p>
          </header>
          <figure className="atlas-poster__frame">
            <img
              className="atlas-poster__art"
              src="/assets/atlas-poster.jpg"
              alt="خريطة القاهرة الجديدة والتوسعات الشرقية — سجل العقارات"
              width={1280}
              height={714}
            />
          </figure>
          <div className="atlas-poster__foot">
            <p className="atlas-poster__stats">
              <span><b>{view.totals.compounds}</b> كومباوند</span>
              <span><b>{view.totals.zones}</b> منطقة</span>
              <span><b>{view.totals.units.toLocaleString('en-US')}</b> وحدة متاحة</span>
            </p>
            <button type="button" className="atlas-cta" onClick={() => setStage('map')}>
              ادخل الخريطة التفاعلية
              <span aria-hidden>←</span>
            </button>
          </div>
          <p className="atlas-attrib">
            {view.source === 'live'
              ? 'المخزون والأعداد مقروءة من قاعدة البيانات مباشرة'
              : 'قائمة ثابتة — تعذّر قراءة المخزون الآن'}
          </p>
        </section>
      ) : (
        <section className="atlas-stage">
          <div className="atlas-mapwrap">
            <AtlasMap
              theme={theme}
              hovered={hovered}
              selected={selected}
              onHover={setHovered}
              onSelect={setSelected}
              zoom={zoom}
              onZoom={setZoom}
              pins={view.pins}
              zones={view.zones}
            />
            {/* Kept inside the map column: absolutely positioned against the
                whole stage it landed on top of the panel's last lines. */}
            <p className="atlas-attrib">Basemap © Esri, HERE, Garmin, © OpenStreetMap contributors</p>
          </div>

          <div className="atlas-tools">
            <button type="button" onClick={() => setStage('poster')} className="atlas-tool" title="البوستر">
              البوستر
            </button>
            <button
              type="button"
              onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
              className="atlas-tool atlas-tool--theme"
            >
              {theme === 'light' ? 'الوضع الليلي' : 'الوضع النهاري'}
            </button>
            <div className="atlas-zoom">
              <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('atlas-zoom', { detail: 1 }))} aria-label="تكبير">+</button>
              <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('atlas-zoom', { detail: -1 }))} aria-label="تصغير">−</button>
            </div>
          </div>

          <aside className="atlas-panel">
            {active ? (
              <>
                <p className="atlas-kicker">{active.zoneAr || active.zoneEn || 'القاهرة الجديدة'}</p>
                <h2 className="atlas-panel__name">{active.nameAr}</h2>
                <p className="atlas-panel__en">{active.nameEn}</p>
                <dl className="atlas-panel__facts">
                  {active.developerAr ? (
                    <div>
                      <dt>المطور</dt>
                      <dd>{active.developerAr}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>المنطقة</dt>
                    <dd>{active.zoneEn || '—'}</dd>
                  </div>
                  <div>
                    <dt>المخزون</dt>
                    <dd>
                      {active.units > 0 ? (
                        <span className="atlas-stock">{active.units.toLocaleString('en-US')} وحدة متاحة</span>
                      ) : (
                        <span className="atlas-muted">لا يوجد مخزون حاليًا</span>
                      )}
                    </dd>
                  </div>
                  {active.units > 0 ? (
                    <>
                      <div>
                        <dt>إيجار / بيع</dt>
                        <dd>
                          {active.rent.toLocaleString('en-US')} / {active.sale.toLocaleString('en-US')}
                        </dd>
                      </div>
                      {active.medianSale > 0 ? (
                        <div>
                          <dt>وسيط سعر البيع</dt>
                          <dd>{money(active.medianSale)}</dd>
                        </div>
                      ) : null}
                      {active.medianRent > 0 ? (
                        <div>
                          <dt>وسيط الإيجار</dt>
                          <dd>{money(active.medianRent)} / شهر</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt>بالفوتوغرافيا</dt>
                        <dd>{active.withPhotos.toLocaleString('en-US')}</dd>
                      </div>
                      <div>
                        <dt>الترتيب</dt>
                        <dd>
                          {active.tiers[1].toLocaleString('en-US')} ملاك متاح ·{' '}
                          {active.tiers[2].toLocaleString('en-US')} بروكرز مميزين ·{' '}
                          {(active.tiers[3] + active.tiers[4]).toLocaleString('en-US')} الباقي
                        </dd>
                      </div>
                    </>
                  ) : null}
                </dl>
                {active.samples.length > 0 ? (
                  <ul className="atlas-list">
                    {active.samples.map((u) => (
                      <li key={u.code} className="atlas-unit">
                        <span title={u.code}>
                          <i className={`atlas-tier atlas-tier--${u.tier}`} aria-hidden />
                          {u.code}
                        </span>
                        <b>{u.price > 0 ? money(u.price) : 'بالسؤال'}</b>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className={`atlas-conf atlas-conf--${active.confidence}`}>
                  {CONFIDENCE_LABEL[active.confidence]?.ar || CONFIDENCE_LABEL.medium.ar}
                </p>
                {active.noteAr ? <p className="atlas-note">{active.noteAr}</p> : null}
                <Link className="atlas-panel__link" href={`/compounds`}>
                  صفحة الكومباوند
                  <span aria-hidden>←</span>
                </Link>
              </>
            ) : (
              <>
                <p className="atlas-kicker">سجل المخزون</p>
                <h2 className="atlas-panel__name">مرّر على أي كومباوند</h2>
                <p className="atlas-panel__en">Hover a compound to light it and its zone</p>
                <ul className="atlas-list">
                  {withStock.map((c) => (
                    <li key={c.code}>
                      <button type="button" onClick={() => setSelected(c.code)}>
                        <span>{c.nameAr}</span>
                        <b>{c.units.toLocaleString('en-US')}</b>
                      </button>
                    </li>
                  ))}
                </ul>
                {withStock.length === 0 ? <p className="atlas-muted">لا يوجد مخزون مسجل بعد.</p> : null}
              </>
            )}
            {activeZone ? (
              <p className="atlas-zone">
                المنطقة المضاءة: <b>{activeZone.nameAr}</b> · {activeZone.members.length} نقطة
              </p>
            ) : null}
          </aside>

          <div className="atlas-legend">
            <span><i className="dot dot--pin" /> إحداثيات جوجل</span>
            <span><i className="dot dot--soft" /> شارع / منطقة</span>
            <span><i className="dot dot--est" /> تقديرية</span>
            <span className="atlas-legend__zoom">تكبير {zoom}</span>
          </div>
        </section>
      )}
    </div>
  );
}
