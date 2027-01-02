'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';
import {
  ARTERIAL_ROADS,
  AUC_HUB,
  MAP_VIEWBOX,
  MASTERPLAN_COMPOUNDS,
  PX_PER_KM,
  URBAN_CADASTRE_PATHS,
  cardinalDirection,
  compoundFootprintPath,
  distanceKm,
  googleMapsDirectionsUrl,
  googleMapsPlaceUrl,
  latLngsToSvgPath,
  projectLatLng,
  type EnclaveTone,
  type MasterplanCompound,
} from '@/lib/site/masterplan-geo';
import styles from './SchematicPlan.module.css';

type Look = { theme: 'light' | 'dark'; lang: 'en' | 'ar' };

export interface SchematicPlanProps {
  /** Optional callback so selecting a compound can filter the catalog below. */
  onSelectCompound?: (compoundName: string) => void;
  /** Optional live published unit count from /api/inventory (never hardcoded). */
  liveUnitCount?: number | null;
}

const COPY = {
  en: {
    title: 'New Cairo Master Map',
    masthead: 'New Cairo City Master Registry — BILINGUAL LIGHT EDITORIAL EDITION',
    mastheadDark: 'New Cairo City Master Registry — MIDNIGHT VECTOR EDITION',
    note: 'Pure vector cartography projected from Google Maps coordinates (true North up). Click any compound for directions or live listings.',
    registry: 'Sierra Registry',
    clickHint: 'Select any compound enclave on the map to inspect its Google Maps coordinates, direction from AUC, and live units.',
    rowCompounds: 'Compounds in catalog',
    rowEnclaves: 'Google-verified enclaves',
    rowUnits: 'Published units (live)',
    rowProjection: 'Zoom quality',
    projectionVal: 'Pure SVG Vector (8×)',
    developer: 'Developer',
    zone: 'District',
    fromAuc: 'From AUC',
    coords: 'Google Maps GPS',
    verified: 'Google Maps Verified',
    approx: 'District Area Center',
    filterUnits: 'Filter available units',
    directions: 'Google Maps Directions',
    openMaps: 'Open in Google Maps',
    reset: 'Reset',
    light: 'Light',
    dark: 'Dark',
    aucLabel: 'AMERICAN UNIVERSITY',
    aucSub: 'IN CAIRO (AUC)',
    goldenSquare: 'GOLDEN SQUARE',
  },
  ar: {
    title: 'خريطة القاهرة الجديدة الرئيسية',
    masthead: 'مدينة القاهرة الجديدة والتوسعات الشرقية — السجل الرئيسي المعتمد',
    mastheadDark: 'مدينة القاهرة الجديدة والتوسعات الشرقية — الإصدار الليلي المتجهي',
    note: 'خريطة متجهية فائقة الدقة مبنية على إحداثيات جوجل مابس الحقيقية (الشمال الجغرافي لأعلى). اضغط على أي كمبوند للاتجاهات أو عرض الوحدات.',
    registry: 'سجل سييرا',
    clickHint: 'اختر أي كمبوند على الخريطة لعرض إحداثيات جوجل مابس، الاتجاه من الجامعة الأمريكية، والوحدات المتاحة.',
    rowCompounds: 'كمبوندات في الدليل',
    rowEnclaves: 'كمبوندات موثقة (جوجل مابس)',
    rowUnits: 'الوحدات المنشورة (مباشر)',
    rowProjection: 'جودة التكبير',
    projectionVal: 'فيكتور نقي بدون بكسلة (8×)',
    developer: 'المطور',
    zone: 'المنطقة',
    fromAuc: 'من الجامعة الأمريكية',
    coords: 'إحداثيات جوجل مابس',
    verified: 'موقع معتمد من جوجل مابس',
    approx: 'مركز نطاق المدينة',
    filterUnits: 'تصفية الوحدات المتاحة',
    directions: 'الاتجاهات عبر جوجل مابس',
    openMaps: 'فتح في جوجل مابس',
    reset: 'إعادة',
    light: 'فاتح',
    dark: 'داكن',
    aucLabel: 'الجامعة الأمريكية',
    aucSub: 'بالقاهرة (AUC)',
    goldenSquare: 'المربع الذهبي',
  },
} as const;

const LIGHT_TONES: Record<EnclaveTone, { fill: string; stroke: string; text: string }> = {
  navy: { fill: '#1b3d6d', stroke: '#e8d7b7', text: '#ffffff' },
  teal: { fill: '#1c5f72', stroke: '#d7ebe9', text: '#ffffff' },
  gold: { fill: '#8e6b2c', stroke: '#f7e4b4', text: '#fffdf7' },
  slate: { fill: '#2c4c70', stroke: '#dbe4ef', text: '#ffffff' },
};

const DARK_TONES: Record<EnclaveTone, { fill: string; stroke: string; text: string }> = {
  navy: { fill: '#0b223b', stroke: '#38d9f5', text: '#eaf6ff' },
  teal: { fill: '#0a2b3d', stroke: '#22d3ee', text: '#e2fbff' },
  gold: { fill: '#231c0d', stroke: '#f5cf74', text: '#fff5d6' },
  slate: { fill: '#10253c', stroke: '#4fd1f0', text: '#e5f2ff' },
};

export default function SchematicPlan({ onSelectCompound, liveUnitCount }: SchematicPlanProps = {}) {
  const { theme: siteTheme, isAr } = useSite();
  const [look, setLook] = useState<Look>({
    theme: siteTheme === 'dark' ? 'dark' : 'light',
    lang: isAr ? 'ar' : 'en',
  });
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [manualOverride, setManualOverride] = useState(false);

  const drag = useRef<{ x: number; y: number; zx: number; zy: number; moved: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && /[?&](theme|lang)=/.test(window.location.search)) {
      const p = new URLSearchParams(window.location.search);
      setManualOverride(true);
      setLook((o) => ({
        theme: p.get('theme') === 'dark' ? 'dark' : p.get('theme') === 'light' ? 'light' : o.theme,
        lang: p.get('lang') === 'ar' ? 'ar' : p.get('lang') === 'en' ? 'en' : o.lang,
      }));
    }
  }, []);

  useEffect(() => {
    if (!manualOverride) {
      setLook({ theme: siteTheme === 'dark' ? 'dark' : 'light', lang: isAr ? 'ar' : 'en' });
    }
  }, [siteTheme, isAr, manualOverride]);

  const ar = look.lang === 'ar';
  const dk = look.theme === 'dark';
  const t = COPY[look.lang];

  const aucPt = useMemo(() => projectLatLng(AUC_HUB.lat, AUC_HUB.lng), []);
  const goldenSquarePt = useMemo(() => projectLatLng(30.028, 31.543), []);

  const roadGeometry = useMemo(
    () =>
      ARTERIAL_ROADS.map((road) => ({
        ...road,
        path: latLngsToSvgPath(road.waypoints),
        labelPt: projectLatLng(road.labelAnchor[0], road.labelAnchor[1]),
      })),
    [],
  );

  const cadastrePaths = useMemo(
    () => URBAN_CADASTRE_PATHS.map((line) => latLngsToSvgPath(line)),
    [],
  );

  const compoundsGeo = useMemo(
    () =>
      MASTERPLAN_COMPOUNDS.map((c) => {
        const pt = projectLatLng(c.lat, c.lng);
        const path = compoundFootprintPath([c.lat, c.lng], c.footprintKm);
        const distAuc = distanceKm([AUC_HUB.lat, AUC_HUB.lng], [c.lat, c.lng]);
        const dirAuc = cardinalDirection([AUC_HUB.lat, AUC_HUB.lng], [c.lat, c.lng]);
        return { ...c, pt, path, distAuc, dirAuc };
      }),
    [],
  );

  const selectedCompound = useMemo(
    () => compoundsGeo.find((c) => c.id === selectedId) ?? null,
    [compoundsGeo, selectedId],
  );

  const clamp = (s: number, x: number, y: number, w: number, h: number) => ({
    s,
    x: Math.min(0, Math.max(w - w * s, x)),
    y: Math.min(0, Math.max(h - h * s, y)),
  });

  const zoomBy = (factor: number, cx?: number, cy?: number) => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const fx = cx ?? r.width / 2;
    const fy = cy ?? r.height / 2;
    setZ((o) => {
      const s = Math.min(8, Math.max(1, o.s * factor));
      const k = s / o.s;
      return clamp(s, fx - (fx - o.x) * k, fy - (fy - o.y) * k, r.width, r.height);
    });
  };

  const handleSelectCompound = (compound: MasterplanCompound) => {
    setSelectedId((prev) => (prev === compound.id ? null : compound.id));
  };

  const statRows: [string, string][] = [
    [
      t.rowCompounds,
      ar ? HZDATA.compounds.length.toLocaleString('ar-EG') : String(HZDATA.compounds.length),
    ],
    [
      t.rowEnclaves,
      ar ? MASTERPLAN_COMPOUNDS.length.toLocaleString('ar-EG') : String(MASTERPLAN_COMPOUNDS.length),
    ],
    ...(typeof liveUnitCount === 'number' && Number.isFinite(liveUnitCount) && liveUnitCount > 0
      ? [[t.rowUnits, ar ? liveUnitCount.toLocaleString('ar-EG') : liveUnitCount.toLocaleString('en-US')] as [string, string]]
      : []),
    [t.rowProjection, t.projectionVal],
  ];

  const pillClass = (active: boolean) => {
    if (dk) return `${styles.pill} ${styles.pillDark}${active ? ` ${styles.pillDarkActive}` : ''}`;
    return `${styles.pill}${active ? ` ${styles.pillActive}` : ''}`;
  };

  const subClass = dk ? styles.subDark : styles.subLight;
  const statRowClass = `${styles.statRow} ${dk ? styles.statRowDark : styles.statRowLight}`;
  const scale5KmPx = Math.round(5 * PX_PER_KM);

  return (
    <section className={styles.wrapper} dir={ar ? 'rtl' : 'ltr'} aria-label={t.title}>
      <div className={styles.toolbar}>
        <h2 className={styles.heading}>{t.title}</h2>
        <div className={styles.btnGroup}>
          <button
            type="button"
            className={pillClass(!dk)}
            onClick={() => {
              setManualOverride(true);
              setLook((l) => ({ ...l, theme: 'light' }));
            }}
          >
            {t.light}
          </button>
          <button
            type="button"
            className={pillClass(dk)}
            onClick={() => {
              setManualOverride(true);
              setLook((l) => ({ ...l, theme: 'dark' }));
            }}
          >
            {t.dark}
          </button>
          <button
            type="button"
            className={pillClass(!ar)}
            onClick={() => {
              setManualOverride(true);
              setLook((l) => ({ ...l, lang: 'en' }));
            }}
          >
            English
          </button>
          <button
            type="button"
            className={pillClass(ar)}
            onClick={() => {
              setManualOverride(true);
              setLook((l) => ({ ...l, lang: 'ar' }));
            }}
          >
            العربية
          </button>
        </div>

        <div className={styles.zoomGroup}>
          <span className={styles.zoomBadge} aria-live="polite">
            {z.s.toFixed(1)}×
          </span>
          <button type="button" className={pillClass(false)} onClick={() => zoomBy(1.4)} aria-label="Zoom in">
            +
          </button>
          <button type="button" className={pillClass(false)} onClick={() => zoomBy(1 / 1.4)} aria-label="Zoom out">
            −
          </button>
          <button
            type="button"
            className={pillClass(false)}
            onClick={() => {
              setZ({ s: 1, x: 0, y: 0 });
              setSelectedId(null);
            }}
          >
            {t.reset}
          </button>
        </div>
      </div>

      <div
        ref={box}
        className={`${styles.stage} ${dk ? styles.stageDark : styles.stageLight}`}
        style={{ cursor: z.s > 1 ? 'grab' : 'default' }}
        onWheel={(e) => {
          e.preventDefault();
          const r = box.current!.getBoundingClientRect();
          zoomBy(e.deltaY < 0 ? 1.18 : 1 / 1.18, e.clientX - r.left, e.clientY - r.top);
        }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest?.('[data-inspector="true"]')) return;
          drag.current = { x: e.clientX, y: e.clientY, zx: z.x, zy: z.y, moved: false };
          (e.target as Element).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const dx = e.clientX - drag.current.x;
          const dy = e.clientY - drag.current.y;
          if (Math.hypot(dx, dy) > 4) drag.current.moved = true;
          const r = box.current!.getBoundingClientRect();
          setZ((o) => clamp(o.s, drag.current!.zx + dx, drag.current!.zy + dy, r.width, r.height));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <div
          className={styles.viewport}
          style={{ transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})` }}
        >
          <svg
            className={styles.svg}
            viewBox={`0 0 ${MAP_VIEWBOX.width} ${MAP_VIEWBOX.height}`}
            shapeRendering="geometricPrecision"
            textRendering="geometricPrecision"
            role="img"
            aria-label={t.title}
          >
            <defs>
              {/* Light & Dark Canvas Gradients */}
              <radialGradient id="se-bg-light" cx="46%" cy="50%" r="65%">
                <stop offset="0%" stopColor="#fbf8f2" />
                <stop offset="68%" stopColor="#f4efe5" />
                <stop offset="100%" stopColor="#e7dfd0" />
              </radialGradient>
              <radialGradient id="se-bg-dark" cx="46%" cy="50%" r="68%">
                <stop offset="0%" stopColor="#0d1d34" />
                <stop offset="58%" stopColor="#071223" />
                <stop offset="100%" stopColor="#040a14" />
              </radialGradient>

              {/* Golden Highway Metallic Gradient */}
              <linearGradient id="se-gold-highway" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={dk ? '#c89236' : '#a87b32'} />
                <stop offset="50%" stopColor={dk ? '#fae094' : '#e0b96b'} />
                <stop offset="100%" stopColor={dk ? '#c89236' : '#9c712c'} />
              </linearGradient>

              {/* AUC Hub Radial Glow */}
              <radialGradient id="se-auc-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor={dk ? '#fde08d' : '#d6a449'} stopOpacity={dk ? 0.55 : 0.42} />
                <stop offset="60%" stopColor={dk ? '#d9a441' : '#c6933d'} stopOpacity="0.14" />
                <stop offset="100%" stopColor="#c6933d" stopOpacity="0" />
              </radialGradient>

              {/* Metallic Sierra Badge Gradient (Dark Mode) */}
              <linearGradient id="se-silver-badge" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#f1f5f9" />
                <stop offset="48%" stopColor="#cbd5e1" />
                <stop offset="100%" stopColor="#94a3b8" />
              </linearGradient>

              {/* Crisp Vector Glow Filters */}
              <filter id="se-glow-gold" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation={dk ? '4.5' : '2.2'} result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>

              <filter id="se-glow-cyan" x="-25%" y="-25%" width="150%" height="150%">
                <feGaussianBlur stdDeviation="3.4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* 1. Background Surface */}
            <rect
              x="0"
              y="0"
              width={MAP_VIEWBOX.width}
              height={MAP_VIEWBOX.height}
              fill={dk ? 'url(#se-bg-dark)' : 'url(#se-bg-light)'}
            />

            {/* 2. Subtle Architectural Graticule & Urban Cadastre */}
            <g opacity={dk ? 0.22 : 0.28} stroke={dk ? '#28527a' : '#8a99ad'} strokeWidth="0.9" fill="none">
              {[200, 400, 600, 800, 1000, 1200, 1400].map((gx) => (
                <line key={`gx-${gx}`} x1={gx} y1="68" x2={gx} y2="852" strokeDasharray="3 6" />
              ))}
              {[180, 340, 500, 660, 800].map((gy) => (
                <line key={`gy-${gy}`} x1="36" y1={gy} x2="1564" y2={gy} strokeDasharray="3 6" />
              ))}
            </g>

            {/* Real New Cairo District Cadastre Streets */}
            <g
              stroke={dk ? 'rgba(56, 217, 245, 0.14)' : 'rgba(90, 108, 130, 0.2)'}
              strokeWidth="1.2"
              fill="none"
            >
              {cadastrePaths.map((d, i) => (
                <path key={`cad-${i}`} d={d} />
              ))}
            </g>

            {/* 3. Concentric True-Scale Distance Rings from AUC (3 km, 6 km, 10 km) */}
            <g fill="none">
              {[3, 6, 10].map((km) => (
                <g key={`ring-${km}`}>
                  <circle
                    cx={aucPt.x}
                    cy={aucPt.y}
                    r={km * PX_PER_KM}
                    stroke={dk ? 'rgba(245, 207, 116, 0.16)' : 'rgba(176, 134, 62, 0.22)'}
                    strokeWidth={km === 3 ? '1.3' : '1'}
                    strokeDasharray={km === 3 ? undefined : '5 5'}
                  />
                  <text
                    x={aucPt.x}
                    y={aucPt.y - km * PX_PER_KM - 5}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="600"
                    letterSpacing="0.08em"
                    fill={dk ? 'rgba(245, 207, 116, 0.45)' : 'rgba(130, 96, 38, 0.6)'}
                  >
                    {km} KM
                  </text>
                </g>
              ))}
            </g>

            {/* Golden Square Highlight Zone Halo */}
            <ellipse
              cx={goldenSquarePt.x}
              cy={goldenSquarePt.y}
              rx="92"
              ry="72"
              fill={dk ? 'rgba(245, 207, 116, 0.05)' : 'rgba(198, 147, 61, 0.08)'}
              stroke={dk ? 'rgba(245, 207, 116, 0.35)' : 'rgba(176, 132, 54, 0.42)'}
              strokeWidth="1.2"
              strokeDasharray="6 4"
            />
            <text
              x={goldenSquarePt.x + 8}
              y={goldenSquarePt.y - 56}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              letterSpacing="0.16em"
              fill={dk ? '#f5cf74' : '#8b6320'}
            >
              {t.goldenSquare}
            </text>

            {/* 4. Arterial Highways & 90th Street Spines (Real Google Maps Trajectories) */}
            <g fill="none" strokeLinecap="round" strokeLinejoin="round">
              {roadGeometry.map((road) => {
                const isHighway = road.tier === 'highway';
                const isPrimary = road.tier === 'primary';
                const outerWidth = isHighway ? 11 : isPrimary ? 6.5 : 3.2;
                const coreWidth = isHighway ? 4.4 : isPrimary ? 2.5 : 1.2;

                return (
                  <g key={road.id}>
                    {/* Outer luminous highway glow */}
                    {(isHighway || isPrimary) && (
                      <path
                        d={road.path}
                        stroke={dk ? '#f5cf74' : '#cfa04c'}
                        strokeWidth={outerWidth}
                        opacity={dk ? (isHighway ? 0.34 : 0.24) : isHighway ? 0.28 : 0.18}
                        filter="url(#se-glow-gold)"
                      />
                    )}
                    {/* Highway casing */}
                    <path
                      d={road.path}
                      stroke={dk ? '#634715' : '#8d682a'}
                      strokeWidth={isHighway ? 6.8 : isPrimary ? 4 : 1.8}
                      opacity={isHighway ? 0.92 : isPrimary ? 0.8 : 0.42}
                    />
                    {/* Luminous golden centerline */}
                    <path
                      d={road.path}
                      stroke="url(#se-gold-highway)"
                      strokeWidth={coreWidth}
                      opacity={isHighway ? 1 : isPrimary ? 0.95 : 0.55}
                    />
                  </g>
                );
              })}
            </g>

            {/* 5. Compound Enclaves (Verified Google Maps Positions) */}
            <g>
              {compoundsGeo.map((c) => {
                const isSelected = selectedId === c.id;
                const isHovered = hoveredId === c.id;
                const palette = dk ? DARK_TONES[c.tone] : LIGHT_TONES[c.tone];
                const labelX = c.pt.x + (c.labelOffset?.[0] ?? 0);
                const labelY = c.pt.y + (c.labelOffset?.[1] ?? 0);
                const hasLeader =
                  c.labelOffset && (Math.abs(c.labelOffset[0]) > 14 || Math.abs(c.labelOffset[1]) > 14);
                const primaryLabel = ar ? c.nameAr : c.nameEn;

                return (
                  <g
                    key={c.id}
                    className={styles.enclave}
                    role="button"
                    tabIndex={0}
                    aria-label={`${c.nameEn} (${c.nameAr}) — ${c.zoneEn}`}
                    aria-pressed={isSelected}
                    onMouseEnter={() => setHoveredId(c.id)}
                    onMouseLeave={() => setHoveredId((prev) => (prev === c.id ? null : prev))}
                    onClick={() => {
                      if (drag.current?.moved) return;
                      handleSelectCompound(c);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectCompound(c);
                      }
                    }}
                  >
                    {/* Enclave Polygon Footprint */}
                    <path
                      d={c.path}
                      className={styles.enclavePath}
                      fill={isSelected ? (dk ? '#2b200c' : '#8d6522') : palette.fill}
                      fillOpacity={
                        dk
                          ? isSelected
                            ? 0.82
                            : isHovered
                              ? 0.62
                              : 0.42
                          : isSelected
                            ? 0.96
                            : isHovered
                              ? 0.92
                              : 0.84
                      }
                      stroke={isSelected ? '#fae094' : palette.stroke}
                      strokeWidth={isSelected ? 2.8 : isHovered ? 2.2 : dk ? 1.5 : 1.15}
                      filter={dk && (isSelected || isHovered || c.featured) ? 'url(#se-glow-cyan)' : undefined}
                    />

                    {/* Exact Verified Google Maps Center Dot */}
                    <circle
                      cx={c.pt.x}
                      cy={c.pt.y}
                      r={isSelected ? 4 : 2.5}
                      fill={isSelected ? '#fae094' : dk ? '#38d9f5' : '#f7e4b4'}
                      stroke={dk ? '#050c18' : '#132744'}
                      strokeWidth="1"
                    />

                    {/* Leader line when label is offset in dense Golden Square */}
                    {hasLeader && (
                      <line
                        x1={c.pt.x}
                        y1={c.pt.y}
                        x2={labelX}
                        y2={labelY - 3}
                        stroke={dk ? 'rgba(126, 232, 250, 0.55)' : 'rgba(27, 60, 110, 0.5)'}
                        strokeWidth="0.9"
                        strokeDasharray="2 2"
                      />
                    )}

                    {/* Crisp Vector Typography Label */}
                    <text
                      x={labelX}
                      y={labelY + 3}
                      textAnchor="middle"
                      fontSize={c.featured ? '10.5' : '9.2'}
                      fontWeight={c.featured || isSelected ? '700' : '600'}
                      letterSpacing={ar ? '0' : '0.06em'}
                      fill={isSelected ? '#fff9e6' : palette.text}
                      paintOrder="stroke"
                      stroke={dk ? '#050c18' : '#122845'}
                      strokeWidth={dk ? '3.4' : '2.8'}
                      strokeLinejoin="round"
                    >
                      {primaryLabel}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* 6. Road Name Labels */}
            <g pointerEvents="none">
              {roadGeometry
                .filter((r) => r.tier !== 'secondary')
                .map((road) => (
                  <g
                    key={`lbl-${road.id}`}
                    transform={`translate(${road.labelPt.x}, ${road.labelPt.y}) rotate(${road.labelAngle ?? 0})`}
                  >
                    <text
                      x="0"
                      y="0"
                      textAnchor="middle"
                      fontSize={road.tier === 'highway' ? '10.5' : '9.2'}
                      fontWeight="700"
                      letterSpacing={ar ? '0' : '0.13em'}
                      fill={dk ? '#fae094' : '#6c4d19'}
                      paintOrder="stroke"
                      stroke={dk ? '#050c18' : '#f6f2ea'}
                      strokeWidth="3.8"
                      strokeLinejoin="round"
                    >
                      {ar ? road.nameAr : road.nameEn}
                    </text>
                  </g>
                ))}
            </g>

            {/* 7. Iconic Central Hub: American University in Cairo (AUC) */}
            <g transform={`translate(${aucPt.x}, ${aucPt.y})`} pointerEvents="none">
              <circle r="44" fill="url(#se-auc-glow)" />
              <rect
                x="-34"
                y="-26"
                width="68"
                height="52"
                rx="11"
                fill={dk ? '#091628' : '#162d4f'}
                stroke={dk ? '#fae094' : '#d4a24c'}
                strokeWidth="2.4"
                filter="url(#se-glow-gold)"
              />
              <rect
                x="-30"
                y="-22"
                width="60"
                height="44"
                rx="8"
                fill="none"
                stroke={dk ? 'rgba(250, 224, 148, 0.45)' : 'rgba(247, 228, 180, 0.5)'}
                strokeWidth="0.9"
              />
              {/* Geometric Gold Star Emblem */}
              <polygon
                points="0,-16 3.5,-10 10,-10 5,-5.5 7,0 0,-3.5 -7,0 -5,-5.5 -10,-10 -3.5,-10"
                fill="#f5cf74"
                transform="translate(0, -1) scale(0.75)"
              />
              <text
                x="0"
                y="6"
                textAnchor="middle"
                fontSize="7.2"
                fontWeight="700"
                letterSpacing={ar ? '0' : '0.07em'}
                fill="#fff6dc"
              >
                {t.aucLabel}
              </text>
              <text
                x="0"
                y="15.5"
                textAnchor="middle"
                fontSize="7"
                fontWeight="700"
                letterSpacing={ar ? '0' : '0.07em'}
                fill="#f5cf74"
              >
                {t.aucSub}
              </text>
            </g>

            {/* 8. Editorial Outer Frame & Masthead */}
            <g pointerEvents="none">
              <rect
                x="18"
                y="18"
                width={MAP_VIEWBOX.width - 36}
                height={MAP_VIEWBOX.height - 36}
                rx="16"
                fill="none"
                stroke={dk ? 'rgba(245, 207, 116, 0.28)' : '#7f8c9d'}
                strokeWidth="1.6"
              />
              <rect
                x="24"
                y="24"
                width={MAP_VIEWBOX.width - 48}
                height={MAP_VIEWBOX.height - 48}
                rx="12"
                fill="none"
                stroke={dk ? 'rgba(56, 217, 245, 0.16)' : 'rgba(138, 153, 173, 0.45)'}
                strokeWidth="0.9"
              />

              {/* Top Editorial Masthead Plate */}
              <rect
                x="330"
                y="12"
                width="940"
                height="34"
                rx="17"
                fill={dk ? '#071324' : '#fbf8f2'}
                stroke={dk ? 'rgba(245, 207, 116, 0.42)' : '#b9a684'}
                strokeWidth="1.2"
              />
              <text
                x="800"
                y="34"
                textAnchor="middle"
                fontSize="13.5"
                fontWeight="700"
                letterSpacing={ar ? '0' : '0.08em'}
                fill={dk ? '#f5e6c4' : '#1b2f4b'}
              >
                {dk ? t.mastheadDark : t.masthead}
              </text>
            </g>

            {/* 9. Classic Engraved Vector Compass Rose (True North Up) */}
            <g transform="translate(88, 804)" pointerEvents="none">
              <circle
                r="42"
                fill={dk ? 'rgba(7, 18, 35, 0.85)' : 'rgba(251, 248, 242, 0.9)'}
                stroke={dk ? '#d4a24c' : '#8d682a'}
                strokeWidth="1.5"
              />
              <circle
                r="35"
                fill="none"
                stroke={dk ? 'rgba(245, 207, 116, 0.35)' : 'rgba(141, 104, 42, 0.45)'}
                strokeWidth="0.8"
                strokeDasharray="2 3"
              />
              {/* 4-point primary star */}
              <polygon points="0,-29 6,-6 0,0" fill={dk ? '#fae094' : '#8d682a'} />
              <polygon points="0,-29 -6,-6 0,0" fill={dk ? '#a87b32' : '#cfa04c'} />
              <polygon points="0,29 6,6 0,0" fill={dk ? '#634715' : '#9c8661'} />
              <polygon points="0,29 -6,6 0,0" fill={dk ? '#a87b32' : '#c6b18d'} />
              <polygon points="29,0 6,6 0,0" fill={dk ? '#a87b32' : '#cfa04c'} />
              <polygon points="29,0 6,-6 0,0" fill={dk ? '#fae094' : '#8d682a'} />
              <polygon points="-29,0 -6,6 0,0" fill={dk ? '#634715' : '#9c8661'} />
              <polygon points="-29,0 -6,-6 0,0" fill={dk ? '#a87b32' : '#c6b18d'} />
              <circle r="3.2" fill={dk ? '#071324' : '#fbf8f2'} stroke="#d4a24c" strokeWidth="1.2" />
              <text x="0" y="-31" textAnchor="middle" fontSize="10" fontWeight="800" fill={dk ? '#fae094' : '#1b2f4b'}>
                N
              </text>
              <text x="0" y="39" textAnchor="middle" fontSize="9" fontWeight="700" fill={dk ? '#9fb5cc' : '#53647a'}>
                S
              </text>
              <text x="35" y="3.5" textAnchor="middle" fontSize="9" fontWeight="700" fill={dk ? '#9fb5cc' : '#53647a'}>
                E
              </text>
              <text x="-35" y="3.5" textAnchor="middle" fontSize="9" fontWeight="700" fill={dk ? '#9fb5cc' : '#53647a'}>
                W
              </text>
            </g>

            {/* 10. True-Scale Metric Scale Bar (5 KM = exact projected length) */}
            <g transform="translate(158, 824)" pointerEvents="none">
              <text
                x="0"
                y="-8"
                fontSize="9"
                fontWeight="700"
                letterSpacing="0.12em"
                fill={dk ? '#9fb5cc' : '#4a5a6e'}
              >
                TRUE METRIC SCALE (GOOGLE MAPS)
              </text>
              <rect x="0" y="0" width={scale5KmPx / 2} height="6" fill={dk ? '#fae094' : '#1b3c6e'} />
              <rect
                x={scale5KmPx / 2}
                y="0"
                width={scale5KmPx / 2}
                height="6"
                fill={dk ? '#1b3c6e' : '#d4a24c'}
                stroke={dk ? '#fae094' : '#1b3c6e'}
                strokeWidth="0.8"
              />
              <text x="0" y="18" fontSize="9" fontWeight="700" fill={dk ? '#dbe7f4' : '#1b2f4b'}>
                0
              </text>
              <text
                x={scale5KmPx / 2}
                y="18"
                textAnchor="middle"
                fontSize="9"
                fontWeight="700"
                fill={dk ? '#dbe7f4' : '#1b2f4b'}
              >
                2.5 km
              </text>
              <text
                x={scale5KmPx}
                y="18"
                textAnchor="middle"
                fontSize="9"
                fontWeight="700"
                fill={dk ? '#dbe7f4' : '#1b2f4b'}
              >
                5 km
              </text>
            </g>

            {/* 11. Sierra Estates Vector Brand Emblem (Bottom-Right) */}
            <g transform="translate(1448, 792)" pointerEvents="none">
              <rect
                x="-64"
                y="-34"
                width="142"
                height="86"
                rx="12"
                fill={dk ? 'url(#se-silver-badge)' : 'rgba(251, 248, 242, 0.94)'}
                stroke={dk ? '#e2e8f0' : '#c6b391'}
                strokeWidth="1.2"
              />
              {/* Crisp Geometric Mountain / S-Crest */}
              <path
                d="M -14,2 L 0,-20 L 14,2 L 24,-10 L 34,2 Z"
                fill="none"
                stroke={dk ? '#0f172a' : '#1b3c6e'}
                strokeWidth="2.4"
                strokeLinejoin="round"
              />
              <path
                d="M -6,-11 L 10,-23 L 22,-14"
                fill="none"
                stroke={dk ? '#9a6d20' : '#c68b58'}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <text
                x="7"
                y="22"
                textAnchor="middle"
                fontSize="13.5"
                fontWeight="800"
                letterSpacing="0.16em"
                fill={dk ? '#0f172a' : '#1b2f4b'}
              >
                SIERRA
              </text>
              <text
                x="7"
                y="35"
                textAnchor="middle"
                fontSize="8.5"
                fontWeight="700"
                letterSpacing="0.24em"
                fill={dk ? '#334155' : '#6b7b8f'}
              >
                ESTATES
              </text>
            </g>
          </svg>
        </div>

        {/* Floating Frosted-Glass Registry & Selected Compound Inspector */}
        <aside
          data-inspector="true"
          className={`${styles.inspector} ${dk ? styles.inspectorDark : styles.inspectorLight}`}
          dir={ar ? 'rtl' : 'ltr'}
          aria-live="polite"
        >
          {selectedCompound ? (
            <>
              <div className={styles.inspectorHeader}>
                <div>
                  <h3 className={styles.inspectorTitle}>
                    {ar ? selectedCompound.nameAr : selectedCompound.nameEn}
                  </h3>
                  <p className={`${styles.inspectorSub} ${subClass}`}>
                    {ar ? selectedCompound.nameEn : selectedCompound.nameAr}
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.closeBtn}
                  onClick={() => setSelectedId(null)}
                  aria-label="Close details"
                >
                  ×
                </button>
              </div>

              <span
                className={`${styles.badge} ${
                  selectedCompound.googleVerified
                    ? dk
                      ? styles.badgeVerifiedDark
                      : styles.badgeVerifiedLight
                    : dk
                      ? styles.badgeApproxDark
                      : styles.badgeApproxLight
                }`}
              >
                {selectedCompound.googleVerified ? t.verified : t.approx}
              </span>

              <div className={statRowClass}>
                <span className={subClass}>{t.developer}</span>
                <b>{selectedCompound.developerEn}</b>
              </div>
              <div className={statRowClass}>
                <span className={subClass}>{t.zone}</span>
                <b>{ar ? selectedCompound.zoneAr : selectedCompound.zoneEn}</b>
              </div>
              <div className={statRowClass}>
                <span className={subClass}>{t.fromAuc}</span>
                <b>
                  {selectedCompound.distAuc.toFixed(1)} km{' '}
                  {ar ? selectedCompound.dirAuc.ar : selectedCompound.dirAuc.en}
                </b>
              </div>
              <div className={statRowClass}>
                <span className={subClass}>{t.coords}</span>
                <b>
                  {selectedCompound.lat.toFixed(4)}°N, {selectedCompound.lng.toFixed(4)}°E
                </b>
              </div>

              <div className={styles.actions}>
                {onSelectCompound && (
                  <button
                    type="button"
                    className={`${styles.actionPrimary} ${
                      dk ? styles.actionPrimaryDark : styles.actionPrimaryLight
                    }`}
                    onClick={() => onSelectCompound(selectedCompound.catalogName)}
                  >
                    {t.filterUnits}
                  </button>
                )}
                <a
                  href={googleMapsDirectionsUrl(selectedCompound.lat, selectedCompound.lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${styles.actionSecondary} ${
                    dk ? styles.actionSecondaryDark : styles.actionSecondaryLight
                  }`}
                >
                  {t.directions} ↗
                </a>
                <a
                  href={googleMapsPlaceUrl(selectedCompound.lat, selectedCompound.lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${styles.actionSecondary} ${
                    dk ? styles.actionSecondaryDark : styles.actionSecondaryLight
                  }`}
                >
                  {t.openMaps} ↗
                </a>
              </div>
            </>
          ) : (
            <>
              <div className={styles.inspectorHeader}>
                <h3 className={styles.inspectorTitle}>{t.registry}</h3>
              </div>
              {statRows.map(([label, value]) => (
                <div key={label} className={statRowClass}>
                  <span className={subClass}>{label}</span>
                  <b>{value}</b>
                </div>
              ))}
              <p className={`${styles.hint} ${subClass}`}>{t.clickHint}</p>
            </>
          )}
        </aside>
      </div>

      <p className={`${styles.footnote} ${subClass}`}>
        <span>{t.note}</span>
      </p>
    </section>
  );
}
