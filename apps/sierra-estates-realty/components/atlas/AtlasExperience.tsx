'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ATLAS_COMPOUNDS, ATLAS_TOTALS, ATLAS_ZONES, chipsFor, stockFor } from '@/lib/atlas/compounds';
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

export default function AtlasExperience() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [stage, setStage] = useState<'poster' | 'map'>('poster');
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>('SV');
  const [zoom, setZoom] = useState(12);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('stage') === 'map') setStage('map');
    if (params.get('theme') === 'dark') setTheme('dark');
  }, []);

  const active = ATLAS_COMPOUNDS.find((c) => c.code === (hovered || selected)) || null;
  const activeZone = active ? ATLAS_ZONES.find((z) => z.nameEn === active.zoneEn) : null;
  const stock = active ? stockFor(active) : null;
  const chips = active ? chipsFor(active) : [];
  const askHref = active
    ? `https://wa.me/201092048333?text=${encodeURIComponent(
        `مرحبًا سيرا إستيتس، عايز أعرف المتاح في ${active.nameAr} — وحدات وأسعار وخطة السداد.`
      )}`
    : '#';

  const withStock = useMemo(
    () => ATLAS_COMPOUNDS.filter((c) => (stockFor(c) || 0) > 0).sort((a, b) => (stockFor(b) || 0) - (stockFor(a) || 0)),
    []
  );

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
              <span><b>{ATLAS_TOTALS.compounds}</b> كومباوند</span>
              <span><b>{ATLAS_TOTALS.zones}</b> منطقة</span>
              <span><b>{ATLAS_TOTALS.stock}</b> وحدة متاحة</span>
            </p>
            <button type="button" className="atlas-cta" onClick={() => setStage('map')}>
              ادخل الخريطة التفاعلية
              <span aria-hidden>←</span>
            </button>
          </div>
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
            />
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
                <p className="atlas-kicker">{active.zoneAr}</p>
                <h2 className="atlas-panel__name">{active.nameAr}</h2>
                <p className="atlas-panel__en">{active.nameEn}</p>
                <dl className="atlas-panel__facts">
                  <div>
                    <dt>المطور</dt>
                    <dd>{active.developerAr}</dd>
                  </div>
                  <div>
                    <dt>المنطقة</dt>
                    <dd>{active.zoneEn}</dd>
                  </div>
                  <div>
                    <dt>المخزون</dt>
                    <dd>
                      {stock === null ? (
                        <span className="atlas-muted">منطقة — بدون وحدات</span>
                      ) : stock > 0 ? (
                        <span className="atlas-stock">{stock} وحدة متاحة</span>
                      ) : (
                        <span className="atlas-muted">لا يوجد مخزون حاليًا</span>
                      )}
                    </dd>
                  </div>
                </dl>
                <p className={`atlas-conf atlas-conf--${active.confidence}`}>
                  {CONFIDENCE_LABEL[active.confidence].ar}
                </p>
                {active.noteAr ? <p className="atlas-note">{active.noteAr}</p> : null}
                {chips.length > 0 ? (
                  <div className="atlas-chips">
                    {chips.map((chip) => (
                      <span key={`${chip.tone}-${chip.labelAr}`} className={`atlas-chip atlas-chip--${chip.tone}`}>
                        <b>{chip.count}</b>
                        {chip.labelAr}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="atlas-actions">
                  <a className="atlas-cta atlas-cta--ask" href={askHref} target="_blank" rel="noopener noreferrer">
                    اسأل عن {active.nameAr}
                  </a>
                  <Link className="atlas-panel__link" href={`/compounds`}>
                    صفحة الكومباوند
                    <span aria-hidden>←</span>
                  </Link>
                </div>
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
                        <b>{stockFor(c)}</b>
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
          <p className="atlas-attrib">Basemap © Esri, HERE, Garmin, © OpenStreetMap contributors</p>
        </section>
      )}
    </div>
  );
}
