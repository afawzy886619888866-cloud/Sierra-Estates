'use client';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
const HomeAreaMap = dynamic(() => import('@/components/site/HomeAreaMap'), { ssr: false, loading: () => <div className="registry-loading" role="status">Loading map…</div> });
import SiteShell from '@/components/site/SiteShell';
import SchematicPlan from '@/components/site/SchematicPlan';
import { useSite } from '@/lib/site/SiteContext';
import { loadInventoryPages, InventoryTraversalError } from '@/lib/client/inventory-pages';
import type { InventoryUnit } from '@/lib/inventory/types';
import { isStockPhotoUrl } from '@/lib/site/luxury-images';
import { HZDATA } from '@/lib/site/data';
import { GOOGLE_UNVERIFIED_COMPOUNDS } from '@/lib/site/map-verified';
import '@/app/site-styles/available-units.css';

// Catalog names that mean one of the mapped compounds. Everything else without a
// compound of its own ("New Cairo", "New Cairo (General)", "5th Settlement") has no
// pin to draw, and the map says so instead of inventing one.
const COMPOUND_ALIASES: Record<string, string> = {
  'lake view': 'Lake View Residence',
  'palm hills': 'Palm Hills New Cairo',
  'villette sodic': 'Villette',
  'eastown sodic': 'Eastown',
  'azad': 'Azad & Azad Views',
};
function resolveCompound(raw: string | null | undefined): string {
  const key = (raw || '').toLowerCase().trim();
  return COMPOUND_ALIASES[key] || (raw || '');
}
function photoLinks(unit: InventoryUnit) {
  return [...new Set([unit.img, ...(unit.images || [])].filter((v): v is string => typeof v === 'string' && /^https:\/\//.test(v) && !isStockPhotoUrl(v) && !/placeholder|dummyimage/.test(v)))];
}
function UnitPhoto({ unit, isAr }: { unit: InventoryUnit; isAr: boolean }) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const photos = photoLinks(unit).filter(p => !failed.includes(p));
  const current = photos[index % Math.max(photos.length, 1)];
  return <div className="au-photo">
    {current ? <a href={`/property/${encodeURIComponent(unit.id)}`} aria-label={isAr ? 'تفاصيل الوحدة' : 'Property details'}>
      <Image
        src={current}
        alt={`${unit.propertyType || ''} · ${unit.compound || unit.location}`}
        fill
        sizes="(max-width: 600px) 100vw, (max-width: 1000px) 50vw, 33vw"
        unoptimized
        onError={() => { setFailed(v => [...v, current]); setIndex(0); }}
      />
    </a> : <div className="au-no-photo"><span aria-hidden="true">▧</span><b>{isAr ? 'صور الوحدة غير متاحة حالياً' : 'Unit photos not available yet'}</b><small>{isAr ? 'لا نستخدم صور وحدات أخرى' : 'No substitute property photos'}</small></div>}
    <span className="au-deal">{unit.mode === 'rent' ? (isAr ? 'للإيجار' : 'For rent') : (isAr ? 'للبيع' : 'For sale')}</span>
    {photos.length > 1 && <div className="au-photo-controls"><button type="button" aria-label={isAr ? 'الصورة السابقة' : 'Previous photo'} onClick={() => setIndex(v => (v + photos.length - 1) % photos.length)}>‹</button><span>{index % photos.length + 1} / {photos.length}</span><button type="button" aria-label={isAr ? 'الصورة التالية' : 'Next photo'} onClick={() => setIndex(v => (v + 1) % photos.length)}>›</button></div>}
    {current && <span className="au-sierra-badge" title="Sierra Estates"><Image src="/assets/sierra-blue-shield.png" alt="Sierra Estates" width={22} height={29} unoptimized /></span>}
    {current && <span className="au-photo-source">{isAr ? 'صور مرفقة بالسجل' : 'Listing photo links'}</span>}
  </div>;
}
export default function AvailableUnits({ mapMode = false, topSlot = null, showMasterPlan = false }: { mapMode?: boolean; topSlot?: React.ReactNode; showMasterPlan?: boolean }) {
  const { isAr } = useSite();
  const [units, setUnits] = useState<InventoryUnit[]>([]);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState('all');
  const [photosOnly, setPhotosOnly] = useState(false);
  const [visible, setVisible] = useState(18);
  // The results map is closed until the visitor filters something (see au-map-reveal).
  const [mapDismissed, setMapDismissed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError(false); setComplete(false);
    loadInventoryPages('', { signal: controller.signal, onProgress: p => { setUnits(p.units); setComplete(p.complete); } })
      .then(p => { setUnits(p.units); setComplete(p.complete); })
      .catch(e => { if (controller.signal.aborted) return; if (e instanceof InventoryTraversalError) setUnits(e.partial.units); setError(true); });
    return () => controller.abort();
  }, [retry]);
  const filtered = useMemo(() => units.filter(u => (mode === 'all' || u.mode === mode) && (!photosOnly || photoLinks(u).length > 0) && `${u.code} ${u.compound} ${u.location} ${u.propertyType}`.toLowerCase().includes(query.toLowerCase())).sort((a,b) => Number(photoLinks(b).length > 0) - Number(photoLinks(a).length > 0)), [units, mode, photosOnly, query]);
  // Filter-driven map: only the compounds present in the current results are plotted,
  // using the compound coordinates that were checked against Google Maps.
  const mapAreas = useMemo(() => {
    const wanted = new Set(filtered.map(u => resolveCompound(u.compound || u.location).toLowerCase().trim()).filter(Boolean));
    return (HZDATA.compounds as { n: string; c: [number, number] }[])
      .filter(c => wanted.has(c.n.toLowerCase().trim()))
      .map(c => ({ n: c.n, c: c.c }));
  }, [filtered]);
  const pinnedCount = useMemo(() => {
    const mapped = new Set(mapAreas.map(a => a.n.toLowerCase().trim()));
    return filtered.filter(u => mapped.has(resolveCompound(u.compound || u.location).toLowerCase().trim())).length;
  }, [filtered, mapAreas]);
  const unverifiedShown = useMemo(() => mapAreas.filter(a => GOOGLE_UNVERIFIED_COMPOUNDS.has(a.n)).map(a => a.n), [mapAreas]);
  const hasFilter = query.trim() !== '' || mode !== 'all' || photosOnly;
  const showMap = mapMode && hasFilter && !mapDismissed;
  const withPhotos = units.filter(u => photoLinks(u).length > 0).length;
  return <SiteShell active="properties"><main className={`au-main${mapMode ? ' au-master' : ''}`}>
    <header className="au-heading"><div><p className="au-eyebrow">SIERRA ESTATES · FIFTH SETTLEMENT</p><h1>{mapMode ? (isAr ? 'خريطة الأماكن. تفاصيل حقيقية.' : 'Explore the map. Find your address.') : (isAr ? 'مكانك الجاي، بصورة أوضح.' : 'Your next address. A clearer view.')}</h1><p>{isAr ? 'بيع وإيجار من الكتالوج المنشور. صور مرفقة حيث تتوفر، وتفاصيل من سجل كل وحدة.' : 'Rent and resale from the published catalog. Attached photos where available, with each property’s recorded details.'}</p></div><Link href={mapMode ? "/properties" : "/master-map"} className="au-map-link">{mapMode ? (isAr ? 'عرض الوحدات ↗' : 'Browse properties ↗') : (isAr ? 'استكشف الخريطة ↗' : 'Explore the map ↗')}</Link></header>
    {mapMode && showMasterPlan && <SchematicPlan onSelectCompound={name => { setQuery(name); setVisible(18); setMapDismissed(false); }} />}
    {mapMode && topSlot}
    <section className="au-search" aria-label={isAr ? 'تصفية الوحدات' : 'Filter properties'}>
      <label className="au-query">{isAr ? 'ابحث عن مكان' : 'Find a place'}<input value={query} onChange={e => { setQuery(e.target.value); setVisible(18); setMapDismissed(false); }} placeholder={isAr ? 'الكمبوند، نوع العقار، أو الكود' : 'Compound, property type or reference'} /></label>
      <label>{isAr ? 'نوع العرض' : 'Looking to'}<select value={mode} onChange={e => { setMode(e.target.value); setVisible(18); setMapDismissed(false); }}><option value="all">{isAr ? 'بيع وإيجار' : 'Buy or rent'}</option><option value="sale">{isAr ? 'شراء' : 'Buy'}</option><option value="rent">{isAr ? 'إيجار' : 'Rent'}</option></select></label>
      <label className="au-toggle"><input type="checkbox" checked={photosOnly} onChange={e => { setPhotosOnly(e.target.checked); setVisible(18); setMapDismissed(false); }} />{isAr ? 'بصور مرفقة فقط' : 'With photo links only'}</label>
    </section>
    {mapMode && !hasFilter && <p className="au-map-hint">{isAr ? 'الخريطة مقفولة. فلتر المكان واللي عايزه وهي تفتح على النتيجة.' : 'The map is closed. Filter a place and what you want, and it opens on your result.'}</p>}
    {showMap && <section className="au-map-reveal" aria-label={isAr ? 'خريطة نتائج الفلتر' : 'Map of your filtered results'}>
      <div className="au-map-head">
        <div>
          <p className="au-map-eyebrow">{isAr ? 'فتحت على فلترك' : 'Opened on your filter'}</p>
          <h2>{mapAreas.length ? (isAr ? `${mapAreas.length} منطقة في نتائجك` : `${mapAreas.length} ${mapAreas.length === 1 ? 'compound' : 'compounds'} in your results`) : (isAr ? 'لا منطقة معروفة في النتائج' : 'No mapped compound in these results')}</h2>
        </div>
        <button type="button" className="au-map-close" onClick={() => setMapDismissed(true)}>{isAr ? 'إغلاق الخريطة' : 'Close map'}</button>
      </div>
      {mapAreas.length > 0 && <HomeAreaMap areas={mapAreas} selected={null} onSelect={name => { setQuery(name); setVisible(18); setMapDismissed(false); }} height={420} />}
      <p className="au-map-note">
        {isAr ? 'النقاط على الخريطة مواقع مناطق تم التحقق منها من جوجل مابس، وليست عناوين وحدات.' : 'Points are compound areas checked against Google Maps, not unit addresses.'}
        {unverifiedShown.length > 0 && (isAr ? ` المواقع التالية تقريبية ولم يتم التحقق منها: ${unverifiedShown.join('، ')}.` : ` Approximate and not verified: ${unverifiedShown.join(', ')}.`)}
        {filtered.length - pinnedCount > 0 && (isAr ? ` ${(filtered.length - pinnedCount).toLocaleString()} نتيجة مسجلة باسم منطقة فقط (القاهرة الجديدة، التجمع الخامس) بدون كمبوند، فلا نقطة لها.` : ` ${(filtered.length - pinnedCount).toLocaleString()} results are recorded by area only (New Cairo, 5th Settlement) with no compound, so they have no pin.`)}
      </p>
    </section>}
    <div className="au-results" aria-live="polite"><h2>{isAr ? 'الوحدات المتاحة' : 'Available properties'}</h2><p>{filtered.length.toLocaleString()} {isAr ? 'نتيجة' : 'results'}{!complete && (isAr ? ' · التحميل لم يكتمل' : ' · still loading')} · {withPhotos.toLocaleString()} {isAr ? 'بسجلات صور مرفقة' : 'with attached photo links'}</p></div>
    <p className="au-data-note">{isAr ? 'روابط الصور مسجلة مع الوحدات وليست تأكيداً مستقلاً لحالتها الحالية. بعض الروابط متكررة بين سجلات مختلفة؛ تأكد من الصور والتوافر مع المستشار قبل القرار.' : 'Photos are attached to listing records, not independently verified current-condition images. Some links are shared across records. Confirm the photos and availability with an advisor before deciding.'}</p>
    {error && <div className="au-status" role="alert">{isAr ? 'تعذر استكمال تحميل الكتالوج. النتائج أدناه جزئية.' : 'The catalog could not finish loading. Results below are partial.'} <button type="button" onClick={() => setRetry(v => v + 1)}>{isAr ? 'إعادة المحاولة' : 'Retry'}</button></div>}
    {!units.length && !error && <p className="au-status" role="status">{isAr ? 'جاري تحميل الوحدات المنشورة…' : 'Loading published properties…'}</p>}
    <noscript><p className="au-status">Enable JavaScript to load the live catalog. Contact Sierra Estates for the current property list.</p></noscript>
    <div className="au-grid">{filtered.slice(0,visible).map(u => <article className="au-card" key={u.id}><UnitPhoto unit={u} isAr={isAr} /><div className="au-card-body"><p className="au-price">{u.priceLabel || (isAr ? 'السعر عند الطلب' : 'Price on request')}{u.mode === 'rent' && u.price > 0 && !/\/mo|month|شهر/i.test(u.priceLabel || '') && <small> / {isAr ? 'شهر' : 'month'}</small>}</p><h3><Link href={`/property/${encodeURIComponent(u.id)}`}>{u.compound || u.location}</Link></h3><p className="au-type">{u.propertyType || (isAr ? 'تفاصيل النوع عند الطلب' : 'Property type on request')}</p><div className="au-specs">{u.beds != null && u.beds > 0 && <span>{u.beds} {isAr ? 'غرف' : 'beds'}</span>}{u.area != null && u.area > 0 && <span>{u.area.toLocaleString()} m²</span>}{!u.beds && !u.area && <span>{isAr ? 'المواصفات عند الطلب' : 'Specifications on request'}</span>}</div><div className="au-card-bottom"><span title={u.code || u.id}>{u.code || u.id}</span><Link href={`/property/${encodeURIComponent(u.id)}`}>{isAr ? 'التفاصيل ↗' : 'Details ↗'}</Link></div></div></article>)}</div>
    {complete && !filtered.length && <p className="au-status">{isAr ? 'لا توجد نتائج مطابقة. جرّب تغيير الفلاتر.' : 'No matching properties. Try changing your filters.'}</p>}
    {filtered.length > visible && <button className="au-more" type="button" onClick={() => setVisible(v => v+18)}>{isAr ? 'عرض وحدات أكثر' : 'Show more properties'}</button>}
  </main></SiteShell>;
}
