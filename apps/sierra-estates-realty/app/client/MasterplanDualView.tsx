'use client';

import React, { useMemo, useState } from 'react';
import SiteShell from '@/components/site/SiteShell';
import MasterplanMap from '@/components/Maps/MasterplanMap';
import LiveMap, { type MapUnitPin } from '@/components/Maps/LiveMap';
import { HZDATA } from '@/lib/site/data';
import { useSite } from '@/lib/site/SiteContext';

export default function MasterplanDualView() {
  const { isAr } = useSite();
  const [viewMode, setViewMode] = useState<'masterplan' | 'live'>('masterplan');
  const [selectedCompound, setSelectedCompound] = useState<string>('Mivida');

  const pins: MapUnitPin[] = useMemo(() => {
    const coords = new Map(HZDATA.compounds.map((c) => [c.n.toLowerCase(), c.c]));
    return HZDATA.listings.map((u) => {
      const c = coords.get(u.cmp.toLowerCase()) || [30.015, 31.495];
      return {
        id: String(u.id),
        code: u.code,
        compound: u.cmp,
        lat: c[0],
        lng: c[1],
        priceLabel: u.mode === 'rent' ? `${Math.round(u.price / 1000)}K/mo` : `${u.egpM}M EGP`,
        type: u.type,
        mode: u.mode,
        beds: u.beds,
        area: u.area,
        img: u.img,
      };
    });
  }, []);

  return (
    <SiteShell active="compounds">
      <section className="page-hero">
        <div className="wrap">
          <h1>
            {isAr
              ? 'المخطط ثلاثي الأبعاد وخريطة القاهرة الجديدة'
              : 'Interactive 3D Masterplan & GIS Explorer'}
          </h1>
          <p className="sub">
            {isAr
              ? 'استعرض مجمعات التجمع الخامس ومؤشرات السعر والمساحة في عرض تفاعلي ثنائي وثلاثي الأبعاد.'
              : 'Inspect Fifth Settlement gated compounds, cadastral benchmarks, and unit density in dual 3D/2D modes.'}
          </p>

          <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
            <button
              type="button"
              onClick={() => setViewMode('masterplan')}
              className={viewMode === 'masterplan' ? 'btn btn-navy' : 'btn btn-ghost'}
            >
              {isAr ? 'مخطط المساحات والكمبوندات' : 'Masterplan Sectors'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('live')}
              className={viewMode === 'live' ? 'btn btn-navy' : 'btn btn-ghost'}
            >
              {isAr ? 'الخريطة التفاعلية الحية' : 'Live Coordinate GIS'}
            </button>
          </div>
          {selectedCompound && (
            <div style={{ marginTop: 10, fontSize: 13, color: 'var(--muted)' }}>
              {isAr ? 'المجمع المحدد:' : 'Focused Compound:'} <strong>{selectedCompound}</strong>
            </div>
          )}
        </div>
      </section>

      <section className="block">
        <div className="wrap">
          {viewMode === 'masterplan' ? (
            <MasterplanMap
              units={pins}
              initialLang={isAr ? 'ar' : 'en'}
              initialTheme="dark"
            />
          ) : (
            <LiveMap
              units={pins}
              lang={isAr ? 'ar' : 'en'}
              mode="dark"
              onSelectCompound={(c) => setSelectedCompound(c.nameEn)}
            />
          )}
        </div>
      </section>
    </SiteShell>
  );
}
