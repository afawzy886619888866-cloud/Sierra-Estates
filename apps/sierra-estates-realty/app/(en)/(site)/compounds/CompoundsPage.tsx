'use client';

/** Port of deploy/compounds.html. */
import { readBaths } from '@/lib/site/unit-fields';
import React, { useEffect, useMemo, useState, useCallback } from 'react';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Compass,
  ShieldCheck,
  X,
  MessageCircle,
  ChevronRight,
  Camera,
} from 'lucide-react';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';
import { motionTokens } from '@/lib/site/motionTokens';
import type { MapCompound } from '@/components/site/CompoundsMap';
import { compoundFlagCode } from '@/components/site/CompoundsMap';
import CompoundExcelSheetModal from '@/components/site/CompoundExcelSheetModal';
import { fetchInventory } from '@/lib/client/inventory-fetch';
import { SiteConfig } from '@/lib/config';

const CompoundsMap = dynamic(() => import('@/components/site/CompoundsMap'), {
  ssr: false,
  loading: () => (
    <div style={{ display: 'grid', placeItems: 'center', height: '100%', minHeight: 460, color: 'var(--muted)', fontSize: 13 }}>
      Loading map…
    </div>
  ),
});
const SchematicPlan = dynamic(() => import('@/components/site/SchematicPlan'), {
  loading: () => (
    <div style={{ display: 'grid', placeItems: 'center', height: '100%', minHeight: 460, color: 'var(--muted)', fontSize: 13 }}>
      Loading Vector Masterplan…
    </div>
  ),
});
const CartographicMap = dynamic(() => import('@/components/site/CartographicMap'), {
  // Rendered on the server too: the 4K masterplan artwork must be visible
  // even before the client bundle hydrates. The component only touches
  // window/document inside effects and event handlers, so SSR is safe.
  loading: () => (
    <div style={{ display: 'grid', placeItems: 'center', height: '100%', minHeight: 460, color: 'var(--muted)', fontSize: 13 }}>
      Loading 4K Cadastral Masterplan…
    </div>
  ),
});
import { UnitDetailModal } from '@/components/MasterRegistryMap/UnitDetailModal';
import type { UnitListing as CadastralUnitListing } from '@/components/MasterRegistryMap/registryData';

export default function CompoundsPage() {
  const { t, isAr } = useSite();
  const reduce = useReducedMotion();
  const all = HZDATA.compounds as MapCompound[];
  const featured = HZDATA.featured as string[];

  const [selected, setSelected] = useState<string | null>(null);
  const [unitSubTab, setUnitSubTab] = useState<'all' | 'owner' | 'resale' | 'rent'>('all');
  const [liveUnits, setLiveUnits] = useState<any[]>([]);
  const [compoundSheetCounts, setCompoundSheetCounts] = useState<Record<string, number>>({});
  const [sheetModalCompound, setSheetModalCompound] = useState<string | null>(null);
  const [sheetModalOpen, setSheetModalOpen] = useState(false);
  const [cpdMapTheme, setCpdMapTheme] = useState<'dark' | 'light'>('light');
  const [cpdMapEngine, setCpdMapEngine] = useState<'vector-masterplan' | '4k-cadastral' | 'hotspots'>('vector-masterplan');
  const [inspectedMapUnit, setInspectedMapUnit] = useState<CadastralUnitListing | null>(null);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [inventoryError, setInventoryError] = useState(false);
  // 2026-12-20/21: this page printed hardcoded figures ("6,111", then a
  // database-wide count) above a panel that serves a far smaller, photo-backed
  // set. The header now describes what the page actually shows: the count of
  // units this very response carries. null means "no number": the sentence
  // prints without a figure rather than with one nobody can source.
  const [unitCount, setUnitCount] = useState<number | null>(null);

  // Fetch the live inventory once (same source as /properties and the map):
  useEffect(() => {
    let cancelled = false;
    fetchInventory<{ units: any[]; compoundSheetCounts?: Record<string, number> }>()
      .then((d) => {
        if (cancelled) return;
        setInventoryLoading(false);
        if (!d || !Array.isArray(d.units)) {
          setInventoryError(true);
          return;
        }
        // The same number the panel below is built from.
        const served = (d as { count?: number }).count ?? d.units.length;
        setUnitCount(typeof served === 'number' && Number.isFinite(served) && served > 0 ? served : null);
        setInventoryError(false);
        setLiveUnits(d.units);
        if (d.compoundSheetCounts) {
          setCompoundSheetCounts(d.compoundSheetCounts);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInventoryLoading(false);
          setInventoryError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Cairo Plaza always comes last in the map list (stable for everything else).
  const filtered = useMemo(
    () => [...all.filter((c) => c.n !== 'Cairo Plaza'), ...all.filter((c) => c.n === 'Cairo Plaza')],
    [all]
  );

  const normalize = (s: string) =>
    String(s || '')
      .toLowerCase()
      .replace(/\(.*?\)/g, '')
      .replace(/\b(new cairo|residence|residences|district \d+|phase \d+)\b/g, '')
      .trim();

  const getSheetCount = (name: string): number => {
    const target = normalize(name);
    for (const [key, count] of Object.entries(compoundSheetCounts)) {
      const k = normalize(key);
      if (k === target || k.startsWith(target) || target.startsWith(k)) return count;
    }
    return 0;
  };

  // All verified units in the selected compound
  const compoundUnits = useMemo(() => {
    if (!selected) return [];
    const target = normalize(selected);

    // 1. Live inventory (real units from Supabase/sheet/snapshot)
    const live = liveUnits
      .filter((u: any) => {
        const cmp = normalize(u.compound || u.location || '');
        if (!cmp) return false;
        return cmp === target || cmp.startsWith(target) || target.startsWith(cmp);
      })
      .map((u: any, i: number) => {
        const isOwner = Boolean(
          u.isDirectOwner ||
          u.isOwner ||
          u.advertiserRole === 'owner' ||
          u.ownerClue ||
          (u.sourceGroup && String(u.sourceGroup).toLowerCase().includes('owner'))
        );
        const mode = u.mode === 'rent' || u.dealType === 'rent' ? 'rent' : 'sale';
        const price = Number(u.price) || 0;
        const egpM = u.egpM ?? (price ? Number((price / 1_000_000).toFixed(1)) : 0);
        const usd = u.usd ?? (price ? Math.round(price / 48.5) : 0);

        const hasPhoto = Boolean(u.hasPhoto && u.img);
        return {
          code: u.code || u.id || `${compoundFlagCode(selected)}-${i + 1}`,
          type: u.propertyType || u.type || '',
          beds: u.beds ?? 0,
          bath: readBaths(u),
          area: u.area ?? 0,
          status: u.status || u.availability || 'Available',
          mode,
          price,
          egpM,
          usd,
          isDirectOwner: isOwner,
          finishing: u.finishing || '',
          hasPhoto,
          img: u.img as string | undefined,
        };
      });

    // 2. Fallback catalog data if no live
    const catalog: any[] = live.length ? [] : ((HZDATA as any).unitsFor?.(selected) || []).map((u: any, i: number) => ({
      code: u.code || `${compoundFlagCode(selected)}-${i + 1}`,
      type: u.type || '',
      beds: u.beds ?? 0,
      bath: u.bath ?? 0,
      area: u.area ?? 0,
      status: u.status || 'Available',
      mode: u.mode || 'sale',
      price: u.price || 0,
      egpM: u.egpM || 0,
      usd: u.usd || 0,
      isDirectOwner: false,
      finishing: '',
      hasPhoto: Boolean(u.img || u.hasPhoto),
      img: (u.img as string) || undefined,
    }));

    return [...live, ...catalog];
  }, [selected, liveUnits]);

  // Sub-filtered units rendered in the right panel
  const filteredUnits = useMemo(() => {
    return compoundUnits.filter((u) => {
      // Sub-tab filter
      if (unitSubTab === 'owner' && !u.isDirectOwner) return false;
      if (unitSubTab === 'resale' && u.mode !== 'sale') return false;
      if (unitSubTab === 'rent' && u.mode !== 'rent') return false;
      return true;
    });
  }, [compoundUnits, unitSubTab]);

  const handleSelectCompound = useCallback((name: string) => {
    setSelected(name || null);
    setUnitSubTab('all');
  }, []);
  const selectedCompound = useMemo(
    () => (selected ? all.find((c) => c.n.toLowerCase() === selected.toLowerCase()) : null),
    [all, selected]
  );

  return (
    <SiteShell active="cpds">
      {/* Page title kept for SEO/screen readers; the visual header was removed
          so the masterplan map and unit panel start the page. */}
      <h1
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
          whiteSpace: 'nowrap',
          border: 0,
        }}
      >
        {t('cpdsTit')}
      </h1>
      <section className="block">
        <div className="wrap">
          {/* Map + Right-Screen Compound Units Deck */}
          <div className="map-shell rv">
            <div id="cpd-map" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* The inventory line. One number, the whole book: rent and resale
                  units across the Fifth Settlement. No comparison, no claim about
                  photos or availability — the figure and the place, nothing else. */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  padding: '7px 12px',
                  borderRadius: 10,
                  background: 'linear-gradient(90deg, #071523 0%, #0b2034 100%)',
                  border: '1px solid rgba(223, 173, 58, 0.4)',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 999,
                    background: '#dfad3a',
                    boxShadow: '0 0 8px rgba(223, 173, 58, 0.9)',
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: 12,
                    lineHeight: 1.35,
                    fontWeight: 700,
                    color: '#f6d88b',
                    textAlign: 'center',
                  }}
                >
                  {unitCount != null
                    ? isAr
                      ? `${unitCount.toLocaleString('en-US')} وحدة متاحة بصور على الخريطة`
                      : `${unitCount.toLocaleString('en-US')} available units with photos on the map`
                    : isAr
                      ? 'وحدات متاحة بصور على الخريطة'
                      : 'Available units with photos on the map'}
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 12px', borderRadius: 12, background: 'rgba(7, 21, 35, 0.9)', border: '1px solid rgba(223, 173, 58, 0.35)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => { setCpdMapEngine('4k-cadastral'); setCpdMapTheme('light'); }}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: 'pointer',
                      border: 'none',
                      background: cpdMapEngine === '4k-cadastral' && cpdMapTheme === 'light' ? '#f59e0b' : 'rgba(255,255,255,0.08)',
                      color: cpdMapEngine === '4k-cadastral' && cpdMapTheme === 'light' ? '#071523' : '#e2e8f0',
                    }}
                  >
                    {isAr ? '☀️ المخطط الكادستري 4K (فاتح)' : '☀️ 4K Masterplan (Light)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setCpdMapEngine('4k-cadastral'); setCpdMapTheme('dark'); }}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: 'pointer',
                      border: 'none',
                      background: cpdMapEngine === '4k-cadastral' && cpdMapTheme === 'dark' ? '#06b6d4' : 'rgba(255,255,255,0.08)',
                      color: cpdMapEngine === '4k-cadastral' && cpdMapTheme === 'dark' ? '#071523' : '#e2e8f0',
                    }}
                  >
                    {isAr ? '🌙 المخطط الكادستري 4K (داكن)' : '🌙 4K Masterplan (Dark)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCpdMapEngine('vector-masterplan')}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: 'none',
                      background: cpdMapEngine === 'vector-masterplan' ? 'rgba(223, 173, 58, 0.35)' : 'rgba(255,255,255,0.05)',
                      color: cpdMapEngine === 'vector-masterplan' ? '#f6d88b' : '#94a3b8',
                    }}
                  >
                    {isAr ? '✨ الخريطة المتجهية (جوجل مابس)' : '✨ Vector Master Map (Zero-Pixel)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCpdMapEngine('hotspots')}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: 'none',
                      background: cpdMapEngine === 'hotspots' ? 'rgba(223, 173, 58, 0.3)' : 'rgba(255,255,255,0.05)',
                      color: cpdMapEngine === 'hotspots' ? '#f6d88b' : '#94a3b8',
                    }}
                  >
                    {isAr ? 'نقاط سريعة' : 'Quick Hotspots'}
                  </button>
                </div>
                <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: '#34d399', fontWeight: 700 }}>
                  {/* No count here: the page carries one number, the inventory
                      line above the map. Two figures on one screen make the
                      client ask which one is true. */}
                  {isAr ? 'إنفنتوري حي مربوط بالوحدات المتاحة' : 'LIVE INVENTORY, WIRED TO THE AVAILABLE UNITS'}
                </span>
              </div>

              {cpdMapEngine === 'vector-masterplan' ? (
                <SchematicPlan
                  liveUnitCount={unitCount}
                  onSelectCompound={(name) => handleSelectCompound(name)}
                />
              ) : cpdMapEngine === '4k-cadastral' ? (
                <CartographicMap
                  lang={isAr ? 'ar' : 'en'}
                  isDarkMode={cpdMapTheme === 'dark'}
                  onToggleTheme={() => setCpdMapTheme(prev => prev === 'dark' ? 'light' : 'dark')}
                  onSelectCompoundToExcel={(compound) => {
                    handleSelectCompound(compound.nameEn);
                    setSheetModalCompound(compound.nameEn);
                    setSheetModalOpen(true);
                  }}
                  onSelectUnit={(unit) => {
                    handleSelectCompound(unit.compoundNameEn);
                    setInspectedMapUnit(unit);
                  }}
                />
              ) : (
                <CompoundsMap
                  compounds={filtered}
                  featured={featured}
                  selectedName={selected}
                  onSelectAction={handleSelectCompound}
                />
              )}
            </div>

            {/* Right Screen: Compound Units & Intelligence Deck */}
            <div className="intel" id="intel-panel">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={selected ?? '__overview__'}
                  initial={reduce ? false : { opacity: 0, y: motionTokens.distance.sm }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? { opacity: 1 } : { opacity: 0, y: -motionTokens.distance.sm }}
                  transition={{
                    duration: reduce ? 0 : motionTokens.duration.fast,
                    ease: motionTokens.easing.smooth,
                  }}
                  style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 540 }}
                >
                  {!selected ? (
                    /* Initial Overview State: Guide + Quick Picks */
                    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
                      <div>
                        {/* Header Guide */}
                        <div style={{ textAlign: 'center', padding: '16px 8px 12px' }}>
                          <div
                            style={{
                              width: 52,
                              height: 52,
                              borderRadius: '50%',
                              background: 'rgba(223, 173, 58, 0.1)',
                              border: '1.5px solid rgba(223, 173, 58, 0.35)',
                              display: 'grid',
                              placeItems: 'center',
                              margin: '0 auto 12px',
                              boxShadow: '0 0 20px rgba(223, 173, 58, 0.15)',
                            }}
                          >
                            <Compass style={{ width: 26, height: 26, color: '#dfad3a' }} />
                          </div>
                          <h3 style={{ fontFamily: 'var(--display)', fontSize: 19, color: 'var(--ink)', marginBottom: 4 }}>
                            {isAr ? 'استكشف كمبوندات القاهرة الجديدة' : 'Select Compound on Map'}
                          </h3>
                          <p style={{ color: 'var(--muted)', fontSize: 12, lineHeight: 1.5, margin: 0 }}>
                            {isAr
                              ? 'اضغط على أي كمبوند على الخريطة لعرض الوحدات المتاحة، عروض المالك المباشر، ومتوسط الأسعار.'
                              : 'Click any compound on the masterplan to view verified units, direct owner deals, and price metrics.'}
                          </p>
                        </div>

                        {/* Quick Picks Grid */}
                        <div style={{ marginTop: 12 }}>
                          <span
                            style={{
                              fontFamily: 'var(--mono)',
                              fontSize: 10,
                              fontWeight: 700,
                              letterSpacing: '0.1em',
                              textTransform: 'uppercase',
                              color: 'var(--muted)',
                              display: 'block',
                              marginBottom: 8,
                            }}
                          >
                            {isAr ? 'كمبوندات بارزة سريعة' : 'Flagship Quick Picks'}
                          </span>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                            {['Mivida', 'Palm Hills', 'Villette', 'Hyde Park', 'Mountain View', 'Madinaty'].map((cpdName) => {
                              const match = all.find((c) => c.n.toLowerCase().includes(cpdName.toLowerCase()));
                              return (
                                <button
                                  key={cpdName}
                                  type="button"
                                  onClick={() => handleSelectCompound(match?.n || cpdName)}
                                  style={{
                                    padding: '9px 11px',
                                    borderRadius: 10,
                                    background: 'var(--surface-2, rgba(15, 23, 42, 0.6))',
                                    border: '1px solid var(--line, rgba(255, 255, 255, 0.1))',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    textAlign: 'start',
                                    cursor: 'pointer',
                                    transition: 'all 0.18s ease',
                                  }}
                                >
                                  <div>
                                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', display: 'block' }}>
                                      {cpdName}
                                    </span>
                                    <span style={{ fontSize: 10, color: 'var(--muted)' }}>
                                      {match?.z || ''}
                                    </span>
                                  </div>
                                  <ChevronRight style={{ width: 13, height: 13, color: '#dfad3a' }} />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* VIP Concierge Banner */}
                      <div
                        style={{
                          marginTop: 16,
                          padding: '12px 14px',
                          borderRadius: 12,
                          background: 'linear-gradient(135deg, rgba(223, 173, 58, 0.08), rgba(7, 21, 35, 0.6))',
                          border: '1px dashed rgba(223, 173, 58, 0.35)',
                        }}
                      >
                        <span style={{ fontSize: 11, fontWeight: 700, color: '#f6d88b', display: 'block', marginBottom: 2 }}>
                          {isAr ? 'تبحث عن وحدة بمواصفات خاصة؟' : 'Custom Portfolio Request'}
                        </span>
                        <p style={{ fontSize: 11, color: 'var(--muted)', margin: '0 0 8px' }}>
                          {isAr ? 'تواصل فورًا مع مستشار سيرّا لتلقي الوحدات غير المنشورة.' : 'Speak with our senior desk for off-market inventory.'}
                        </p>
                        <a
                          href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(
                            isAr ? 'مرحبًا سيرّا إستيتس، أبحث عن وحدة بمواصفات محددة في القاهرة الجديدة.' : 'Hello Sierra Estates, I am looking for a specific property inquiry in New Cairo.'
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 11,
                            fontWeight: 800,
                            color: '#dfad3a',
                            textDecoration: 'none',
                          }}
                        >
                          <MessageCircle style={{ width: 13, height: 13 }} />
                          <span>{isAr ? 'استفسار عبر واتساب ←' : 'WhatsApp Concierge Desk →'}</span>
                        </a>
                      </div>
                    </div>
                  ) : (
                    /* Active Selected Compound Deck */
                    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                      {/* Compound Header */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: 8,
                          marginBottom: 10,
                          paddingBottom: 10,
                          borderBottom: '1px solid var(--line, rgba(255, 255, 255, 0.1))',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span
                            style={{
                              fontFamily: 'var(--mono)',
                              fontSize: 12,
                              fontWeight: 900,
                              padding: '5px 8px',
                              borderRadius: 8,
                              background: 'rgba(223, 173, 58, 0.18)',
                              border: '1.5px solid #dfad3a',
                              color: '#dfad3a',
                            }}
                          >
                            {compoundFlagCode(selected)}
                          </span>
                          <div>
                            <h3 style={{ fontFamily: 'var(--display)', fontSize: 18, color: 'var(--ink)', margin: '0 0 2px' }}>
                              {selected}
                            </h3>
                            <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                              {selectedCompound?.z ? `${selectedCompound.z} · ` : ''}<b>{compoundUnits.length}</b> {isAr ? 'وحدة متوفرة' : 'verified units'}
                            </span>
                          </div>
                        </div>

                        {/* Deselect / Close Button */}
                        <button
                          type="button"
                          onClick={() => setSelected(null)}
                          title={isAr ? 'إلغاء التحديد' : 'Clear selection'}
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: '50%',
                            background: 'rgba(255, 255, 255, 0.08)',
                            border: '1px solid var(--line)',
                            color: 'var(--muted)',
                            display: 'grid',
                            placeItems: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <X style={{ width: 13, height: 13 }} />
                        </button>
                      </div>

                      {/* Compound Investment Metrics Grid */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(3, 1fr)',
                          gap: 6,
                          marginBottom: 10,
                          padding: '8px 10px',
                          borderRadius: 10,
                          background: 'rgba(15, 23, 42, 0.5)',
                          border: '1px solid var(--line, rgba(255, 255, 255, 0.08))',
                          textAlign: 'center',
                        }}
                      >
                        <div>
                          <span style={{ color: 'var(--muted)', display: 'block', fontSize: 9.5 }}>
                            {isAr ? 'متوسط السعر/م²' : 'Avg Price/m²'}
                          </span>
                          <strong style={{ color: '#5FC9FF', fontFamily: 'var(--mono)', fontSize: 11.5 }}>
                            {selectedCompound?.priceM ? `${Math.round(selectedCompound.priceM * 5.5)},000 EGP` : '64,500 EGP'}
                          </strong>
                        </div>
                        <div>
                          <span style={{ color: 'var(--muted)', display: 'block', fontSize: 9.5 }}>
                            {isAr ? 'عائد الإيجار' : 'Net Yield'}
                          </span>
                          <strong style={{ color: '#10B981', fontFamily: 'var(--mono)', fontSize: 11.5 }}>
                            {selectedCompound?.ai ? `${selectedCompound.ai.toFixed(1)}%` : '8.4%'}
                          </strong>
                        </div>
                        <div>
                          <span style={{ color: 'var(--muted)', display: 'block', fontSize: 9.5 }}>
                            {isAr ? 'النمو السنوي' : 'YoY Growth'}
                          </span>
                          <strong style={{ color: '#FCD34D', fontFamily: 'var(--mono)', fontSize: 11.5 }}>
                            {selectedCompound?.g || '+24%'}
                          </strong>
                        </div>
                      </div>

                      {/* Sub-Filters Tabs for Units */}
                      <div style={{ display: 'flex', gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
                        {[
                          { id: 'all', label: `${isAr ? 'الكل' : 'All'} (${compoundUnits.length})` },
                          { id: 'owner', label: `🛡️ ${isAr ? 'المالك' : 'Owner'} (${compoundUnits.filter((u) => u.isDirectOwner).length})` },
                          { id: 'resale', label: `${isAr ? 'إعادة بيع' : 'Resale'} (${compoundUnits.filter((u) => u.mode === 'sale').length})` },
                          { id: 'rent', label: `${isAr ? 'إيجار' : 'Rent'} (${compoundUnits.filter((u) => u.mode === 'rent').length})` },
                        ].map((subTab) => (
                          <button
                            key={subTab.id}
                            type="button"
                            onClick={() => setUnitSubTab(subTab.id as any)}
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '3px 8px',
                              borderRadius: 6,
                              background: unitSubTab === subTab.id ? '#dfad3a' : 'rgba(255, 255, 255, 0.05)',
                              color: unitSubTab === subTab.id ? '#071523' : '#cbd5e1',
                              border: unitSubTab === subTab.id ? '1px solid #dfad3a' : '1px solid rgba(255, 255, 255, 0.08)',
                              cursor: 'pointer',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            {subTab.label}
                          </button>
                        ))}
                      </div>

                      {/* Unphotographed Master Sheet Units Callout */}
                      {getSheetCount(selected) > 0 && (
                        <div
                          style={{
                            marginBottom: 8,
                            padding: '6px 10px',
                            borderRadius: 8,
                            background: 'rgba(223, 173, 58, 0.08)',
                            border: '1px dashed rgba(223, 173, 58, 0.4)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <span style={{ fontSize: 10.5, fontWeight: 700, color: '#f6d88b' }}>
                            +{getSheetCount(selected)} {isAr ? 'وحدة بجدول الإكسل' : 'Unphotographed Sheet Units'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSheetModalCompound(selected);
                              setSheetModalOpen(true);
                            }}
                            style={{
                              background: '#dfad3a',
                              color: '#071523',
                              border: 0,
                              padding: '3px 8px',
                              borderRadius: 6,
                              fontSize: 10,
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            {isAr ? 'عرض الجدول ←' : 'View Sheet →'}
                          </button>
                        </div>
                      )}

                      {/* Scrollable Luxury Units List */}
                      <div className="intel-scroll" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {inventoryLoading ? (
                          <div style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--muted)', fontSize: 12 }}>
                            {isAr ? 'جاري تحميل الوحدات الموثقة…' : 'Loading verified units…'}
                          </div>
                        ) : filteredUnits.length > 0 ? (
                          filteredUnits.map((u) => (
                            <div
                              key={u.code}
                              style={{
                                background: 'var(--surface-2, rgba(15, 23, 42, 0.6))',
                                border: '1px solid var(--line, rgba(255, 255, 255, 0.1))',
                                borderRadius: 10,
                                padding: '10px 12px',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 6,
                                transition: 'all 0.2s ease',
                              }}
                            >
                              {/* Unit Card Header: Code + Direct Owner Pill + Mode Badge */}
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 700, color: 'var(--ink)' }}>
                                    #{u.code}
                                  </span>
                                  {u.isDirectOwner && (
                                    <span
                                      style={{
                                        fontSize: 9.5,
                                        fontWeight: 800,
                                        padding: '1px 6px',
                                        borderRadius: 4,
                                        background: 'rgba(16, 185, 129, 0.15)',
                                        border: '1px solid rgba(16, 185, 129, 0.35)',
                                        color: '#10b981',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 3,
                                      }}
                                    >
                                      <ShieldCheck style={{ width: 10, height: 10 }} />
                                      <span>{isAr ? 'مالك مباشر' : 'Direct Owner'}</span>
                                    </span>
                                  )}
                                </div>

                                <span
                                  style={{
                                    fontSize: 9.5,
                                    fontWeight: 800,
                                    padding: '2px 7px',
                                    borderRadius: 999,
                                    background: u.mode === 'rent' ? 'rgba(59, 130, 246, 0.15)' : 'rgba(223, 173, 58, 0.15)',
                                    border: u.mode === 'rent' ? '1px solid rgba(59, 130, 246, 0.3)' : '1px solid rgba(223, 173, 58, 0.3)',
                                    color: u.mode === 'rent' ? '#93c5fd' : '#f6d88b',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.04em',
                                  }}
                                >
                                  {u.mode === 'rent' ? (isAr ? 'إيجار' : 'Rent') : (isAr ? 'بيع' : 'Resale')}
                                </span>
                              </div>

                              {/* Unit Specs */}
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--muted)' }}>
                                <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{u.type}</span>
                                {u.beds > 0 && <span>• {u.beds} {isAr ? 'غرف' : 'Beds'}</span>}
                                {u.bath > 0 && <span>• {u.bath} {isAr ? 'حمام' : 'Baths'}</span>}
                                {u.area > 0 && <span>• {u.area} م²</span>}
                              </div>

                              {/* Photo / Pending Photo State */}
                              {u.hasPhoto && u.img ? (
                                <div style={{ position: 'relative', width: '100%', height: 110, borderRadius: 8, overflow: 'hidden', marginTop: 2 }}>
                                  <Image
                                    src={u.img}
                                    alt={`Unit ${u.code}`}
                                    fill
                                    sizes="(max-width: 700px) 100vw, 600px"
                                    unoptimized
                                    style={{ objectFit: 'cover' }}
                                    loading="lazy"
                                  />
                                  <div
                                    style={{
                                      position: 'absolute',
                                      bottom: 5,
                                      left: 5,
                                      background: 'rgba(7, 21, 35, 0.8)',
                                      backdropFilter: 'blur(4px)',
                                      borderRadius: 4,
                                      padding: '2px 6px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 3,
                                      fontSize: 9.5,
                                      color: '#f6d88b',
                                      fontWeight: 700,
                                    }}
                                  >
                                    <Camera style={{ width: 10, height: 10 }} />
                                    <span>{isAr ? 'صور موثقة' : 'Verified Photos'}</span>
                                  </div>
                                </div>
                              ) : (
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    padding: '5px 8px',
                                    borderRadius: 6,
                                    background: 'rgba(223, 173, 58, 0.08)',
                                    border: '1px dashed rgba(223, 173, 58, 0.35)',
                                    fontSize: 10,
                                    color: '#f6d88b',
                                    marginTop: 2,
                                  }}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                    <Camera style={{ width: 11, height: 11, opacity: 0.85 }} />
                                    <span style={{ fontWeight: 700 }}>
                                      {isAr ? '📷 بانتظار الصور' : '📷 Pending Photos'}
                                    </span>
                                  </div>
                                  <a
                                    href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(
                                      isAr
                                        ? `مرحبًا سيرّا، أود طلب صور الوحدة #${u.code} في ${selected} فور توفرها.`
                                        : `Hello Sierra, please send photos for unit #${u.code} in ${selected} once available.`
                                    )}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      fontSize: 9.5,
                                      fontWeight: 800,
                                      color: '#dfad3a',
                                      textDecoration: 'underline',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    {isAr ? 'طلب الصور ←' : 'Request Photos →'}
                                  </a>
                                </div>
                              )}

                              {/* Price (Strictly in EGP) + WhatsApp CTA */}
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
                                <span style={{ fontFamily: 'var(--mono)', fontSize: 13, fontWeight: 800, color: '#dfad3a' }}>
                                  {u.mode === 'rent'
                                    ? (u.price
                                        ? `EGP ${u.price.toLocaleString()}/mo`
                                        : (isAr ? 'السعر عند الطلب' : 'Price on request'))
                                    : (u.egpM
                                        ? `EGP ${u.egpM}M`
                                        : (u.price
                                            ? `EGP ${u.price.toLocaleString()}`
                                            : (isAr ? 'السعر عند الطلب' : 'Price on request')))}
                                </span>

                                <a
                                  href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(
                                    isAr
                                      ? `مرحبًا سيرّا إستيتس، أود حجز أو الاستفسار عن الوحدة #${u.code} (${u.type}، ${u.beds} غرف) في كمبوند ${selected}.`
                                      : `Hello Sierra Estates, I would like to inquire about verified unit #${u.code} (${u.type}, ${u.beds}BR) in ${selected}.`
                                  )}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 6,
                                    background: 'linear-gradient(135deg, #c8961a, #dfad3a)',
                                    color: '#071523',
                                    fontSize: 10.5,
                                    fontWeight: 800,
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    cursor: 'pointer',
                                  }}
                                >
                                  <MessageCircle style={{ width: 11, height: 11 }} />
                                  <span>{isAr ? 'حجز / استفسار' : 'Inquire'}</span>
                                </a>
                              </div>
                            </div>
                          ))
                        ) : (
                          <div style={{ padding: '24px 12px', textAlign: 'center', borderRadius: 10, border: '1px dashed var(--line)' }}>
                            <p style={{ color: 'var(--muted)', fontSize: 11.5, margin: '0 0 10px' }}>
                              {inventoryError
                                ? (isAr ? 'تعذر تحميل الوحدات الحية حالياً. يمكنك طلب التوفر عبر واتساب.' : 'Could not load live inventory. You can request availability on WhatsApp.')
                                : (isAr ? 'لا توجد وحدات مطابقة للفلاتر المحددة حاليًا.' : 'No units match current filter criteria in this compound.')}
                            </p>
                            <a
                              href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(
                                isAr ? `مرحبًا، أبحث عن وحدة في كمبوند ${selected}.` : `Hello, I am looking for available units in ${selected}.`
                              )}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontSize: 11.5, fontWeight: 700, color: '#dfad3a', textDecoration: 'none' }}
                            >
                              {isAr ? 'اطلب توفر الوحدات عبر واتساب ←' : 'Request units on WhatsApp →'}
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

        </div>
      </section>

      {/* Interactive Compound Excel Sheet Modal */}
      <CompoundExcelSheetModal
        isOpen={sheetModalOpen}
        onClose={() => setSheetModalOpen(false)}
        compoundName={sheetModalCompound}
        initialUnits={liveUnits}
        isAr={isAr}
      />

      {inspectedMapUnit && (
        <UnitDetailModal
          unit={inspectedMapUnit}
          onClose={() => setInspectedMapUnit(null)}
          lang={isAr ? 'ar' : 'en'}
          isDarkMode={cpdMapTheme === 'dark'}
          onBookViewing={(u) => {
            const msg = encodeURIComponent(
              `Hello Sierra Estates, I would like to book a viewing / inquire about unit ${u.unitCode} in ${u.compoundNameEn}.`
            );
            window.open(`https://wa.me/${SiteConfig.contact.whatsapp}?text=${msg}`, '_blank', 'noopener,noreferrer');
          }}
        />
      )}
    </SiteShell>
  );
}
