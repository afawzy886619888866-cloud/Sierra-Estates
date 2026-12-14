'use client';

import { useEffect, useMemo, useState } from 'react';
import type { MasterplanModel } from '@/lib/atlas/masterplan';
import { SHEET_AXIS_LABELS, SHEET_MASS, SHEET_PARCELS, SHEET_PLACES, SHEET_ROADS, SHEET_STREETS } from '@/lib/atlas/reference-sheet';
import { SHEET_STREET_TEXTURE } from '@/lib/atlas/sheet-streets';
import '@/app/site-styles/masterplan.css';

const money = (n: number) => (n > 0 ? `${Math.round(n).toLocaleString('en-US')}` : '—');

type Theme = 'light' | 'dark';

/** Rows the registry card prints. The reference card holds five. */
const REGISTRY_ROWS = 5;

/**
 * The drawn sheet, in the two systems the design pack names:
 *   light — Alexandria: paper ground, navy fabric, tan roads, serif titles;
 *   dark  — Obsidian: near-black ground, cyan road glow, gold axes.
 *
 * The drawing is Ahmed's master plan, digitised: the city mass silhouette, the
 * ring roads, and the place names are traced from his sheet (lib/atlas/
 * reference-sheet), so the shape is his rather than our geography. The numbers
 * on the registry card are live; nothing else on the sheet carries data.
 */
export default function MasterplanAtlas({ model }: { model: MasterplanModel }) {
  const [activeCode, setActiveCode] = useState<string | null>(null);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>('light');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('mp-atlas-theme');
      if (saved === 'dark' || saved === 'light') setTheme(saved);
    } catch {
      /* private mode: keep the default */
    }
  }, []);

  const pickTheme = (next: Theme) => {
    setTheme(next);
    try {
      window.localStorage.setItem('mp-atlas-theme', next);
    } catch {
      /* ignore */
    }
  };

  /** A printed name is live when it matches a compound we actually hold. */
  const codeFor = useMemo(() => {
    const index = new Map<string, string>();
    for (const r of model.regions) {
      const key = r.nameEn.trim().toLowerCase();
      if (!index.has(key)) index.set(key, r.code);
    }
    return (nameEn: string) => index.get(nameEn.trim().toLowerCase()) || null;
  }, [model.regions]);

  const active = useMemo(() => {
    const code = activeCode || selectedCode;
    if (!code) return null;
    return model.regions.find((r) => r.code === code) || null;
  }, [model.regions, activeCode, selectedCode]);

  const registry = useMemo(() => {
    if (!selectedCode) return model.registry;
    const region = model.regions.find((r) => r.code === selectedCode);
    if (!region) return model.registry;
    const own = model.registry.filter((u) => u.compound === region.nameEn);
    return own.length ? own : model.registry;
  }, [model.registry, model.regions, selectedCode]);

  const { width: W, height: H } = model.view;
  const AUC = { x: 800, y: 440 };

  return (
    <div className={`mp-root mp-root--${theme}`}>
      <div className="mp-sheet">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="مخطط القاهرة الجديدة والتوسعات الشرقية"
          className="mp-svg"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <pattern id="mp-streets" width="18" height="18" patternUnits="userSpaceOnUse">
              <path d="M0 5H18M5 0V18" fill="none" className="mp-street-line" strokeWidth="0.6" />
              <path d="M0 13H18" fill="none" className="mp-street-line mp-street-line--fine" strokeWidth="0.4" />
            </pattern>
            <pattern id="mp-streets-fine" width="9" height="9" patternUnits="userSpaceOnUse">
              <path d="M0 2H9M2 0V9" fill="none" className="mp-street-line mp-street-line--fine" strokeWidth="0.35" />
            </pattern>
            <clipPath id="mp-mass-clip">
              {SHEET_MASS.map((d, i) => (
                <polygon key={`clip-${i}`} points={d} />
              ))}
            </clipPath>
            <radialGradient id="mp-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" className="mp-glow-inner" stopOpacity="0.35" />
              <stop offset="100%" className="mp-glow-outer" stopOpacity="0" />
            </radialGradient>
          </defs>

          <rect width={W} height={H} className="mp-ground" />
          <rect width={W} height={H} className="mp-streets" />
          <rect width={W} height={H} fill="url(#mp-streets-fine)" className="mp-streets mp-streets--fine" />

          {/* The city mass, as his sheet draws it */}
          {SHEET_MASS.map((d, i) => (
            <polygon key={`mass-${i}`} points={d} className="mp-mass" />
          ))}

          {/* The fine street lines his sheet draws inside the mass, traced
              from the same sheet. His drawing, not a street survey. */}
          <g clipPath="url(#mp-mass-clip)" pointerEvents="none">
            {SHEET_STREETS.map((d, i) => (
              <polyline key={`street-${i}`} points={d} className="mp-street-fine" fill="none" />
            ))}
          </g>

          {/* The street texture his sheet draws over the built area, lifted
              from the same reference image. Drawing, not a street survey. */}
          <g clipPath="url(#mp-mass-clip)" pointerEvents="none">
            <image href={SHEET_STREET_TEXTURE} x="0" y="0" width={W} height={H} className="mp-sheet-streets" />
          </g>

          {/* The compound parcels his sheet draws inside the mass: his own
              shapes, traced from the sheet. They are drawing, not a claim
              about which compound stands where. */}
          <g clipPath="url(#mp-mass-clip)" pointerEvents="none">
            {SHEET_PARCELS.map((d, i) => (
              <polygon key={`parcel-${i}`} points={d} className="mp-parcel" />
            ))}
          </g>

          {/* Ring roads and axes, traced from the same sheet */}
          {SHEET_ROADS.map((road) => (
            <g key={road.id} className="mp-road mp-road--major">
              <polyline points={road.points} fill="none" className="mp-road__casing" strokeWidth={22} strokeLinecap="round" strokeLinejoin="round" />
              <polyline points={road.points} fill="none" className="mp-road__core" strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
              <polyline points={road.points} fill="none" className="mp-road__line" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ))}

          {SHEET_ROADS.filter((r) => r.label).map((road) => (
            <text
              key={`rl-${road.id}`}
              x={road.label!.x}
              y={road.label!.y}
              className="mp-road-label"
              textAnchor="middle"
              transform={road.label!.angle ? `rotate(${road.label!.angle} ${road.label!.x} ${road.label!.y})` : undefined}
            >
              {road.nameAr}
            </text>
          ))}

          {SHEET_AXIS_LABELS.map((a) => (
            <text
              key={a.nameEn}
              x={a.x}
              y={a.y}
              className="mp-axis-label"
              textAnchor="middle"
              transform={`rotate(${a.angle} ${a.x} ${a.y})`}
            >
              {a.nameEn}
            </text>
          ))}

          {/* The names his sheet prints, on the regions it prints them on */}
          {SHEET_PLACES.map((place, i) => {
            const code = codeFor(place.nameEn);
            const isActive = code && (activeCode || selectedCode) === code;
            const lines = place.nameEn.split(' & ');
            return (
              <g
                key={`${place.nameEn}-${i}`}
                className={`mp-place${isActive ? ' is-active' : ''}${code ? ' is-live' : ''}`}
                onMouseEnter={() => code && setActiveCode(code)}
                onMouseLeave={() => setActiveCode(null)}
                onClick={() => code && setSelectedCode(selectedCode === code ? null : code)}
              >
                {lines.map((line, li) => (
                  <text
                    key={li}
                    x={place.x}
                    y={place.y + li * 13}
                    textAnchor="middle"
                    className="mp-place__en"
                  >
                    {line}
                  </text>
                ))}
                {place.nameAr ? (
                  <text x={place.x} y={place.y + lines.length * 13} textAnchor="middle" className="mp-place__ar">
                    {place.nameAr}
                  </text>
                ) : null}
              </g>
            );
          })}

          {/* AUC at the centre, as his sheet draws it */}
          <g className="mp-auc" pointerEvents="none">
            <circle cx={AUC.x} cy={AUC.y} r="150" fill="url(#mp-glow)" />
            <circle cx={AUC.x} cy={AUC.y} r="92" className="mp-auc__ring" />
            <circle cx={AUC.x} cy={AUC.y} r="148" className="mp-auc__ring mp-auc__ring--outer" />
            <path d={hexagon(AUC.x, AUC.y, 52)} className="mp-auc__hex" />
            <text x={AUC.x} y={AUC.y - 2} textAnchor="middle" className="mp-auc__en">
              AUC
            </text>
            <text x={AUC.x} y={AUC.y + 16} textAnchor="middle" className="mp-auc__ar">
              الجامعة الأمريكية
            </text>
          </g>

          {/* Title block, top-left, as the reference sets it */}
          <g className="mp-titleblock" pointerEvents="none">
            <rect x="36" y="30" width="452" height="82" rx="8" className="mp-titleblock__box" />
            <text x="60" y="60" className="mp-titleblock__en">
              NEW CAIRO &amp; EASTERN EXPANSIONS
            </text>
            <text x="60" y="88" className="mp-titleblock__ar">
              المخطط العام للقاهرة الجديدة وامتداداتها الشرقية
            </text>
          </g>

          {/* Registry card, right, as the reference sets it */}
          <g className="mp-card" pointerEvents="none">
            <rect x="1132" y="286" width="432" height="286" rx="8" className="mp-card__box" />
            <text x="1540" y="318" textAnchor="end" className="mp-card__ar">
              سجل الوحدات
            </text>
            <text x="1156" y="318" className="mp-card__en">
              {active ? active.nameEn.toUpperCase() : 'UNIT REGISTRY'}
            </text>
            <line x1="1156" y1="330" x2="1540" y2="330" className="mp-card__rule" />
            <text x="1156" y="350" className="mp-card__head">Unit Code</text>
            <text x="1300" y="350" className="mp-card__head">Type</text>
            <text x="1408" y="350" className="mp-card__head">BUA</text>
            <text x="1540" y="350" textAnchor="end" className="mp-card__head">Price</text>
            {registry.slice(0, REGISTRY_ROWS).map((u, i) => {
              const y = 378 + i * 38;
              return (
                <g key={`${u.compound}-${u.code}-${i}`}>
                  <line x1="1156" y1={y - 20} x2="1540" y2={y - 20} className="mp-card__row" />
                  <text x="1156" y={y} className="mp-card__code">
                    {shortCode(u.code)}
                  </text>
                  <text x="1300" y={y} className="mp-card__cell">
                    {u.bedrooms ? `${u.bedrooms} bed` : u.dealType === 'rent' ? 'Rent' : 'Sale'}
                  </text>
                  <text x="1408" y={y} className="mp-card__cell">
                    {u.areaSqm ? `${Math.round(u.areaSqm)} m²` : '—'}
                  </text>
                  <text x="1540" y={y} textAnchor="end" className="mp-card__cell mp-card__cell--price">
                    {u.price > 0 ? `${money(u.price)} EGP` : 'On request'}
                  </text>
                </g>
              );
            })}
            {registry.length === 0 ? (
              <text x="1156" y="386" className="mp-card__cell">
                No units published yet
              </text>
            ) : null}
          </g>

          {/* Compass rose */}
          <g transform="translate(96, 764)" className="mp-compass" pointerEvents="none">
            <circle r="46" className="mp-compass__ring" />
            <circle r="33" className="mp-compass__ring mp-compass__ring--inner" />
            <path d="M0,-40 L8,0 L0,40 L-8,0 Z" className="mp-compass__needle" />
            <path d="M-40,0 L0,-7 L40,0 L0,7 Z" className="mp-compass__cross" />
            <text x="0" y="-52" textAnchor="middle" className="mp-compass__n">N</text>
            <text x="0" y="64" textAnchor="middle" className="mp-compass__s">S</text>
            <text x="-58" y="4" textAnchor="middle" className="mp-compass__s">W</text>
            <text x="58" y="4" textAnchor="middle" className="mp-compass__s">E</text>
          </g>

          {/* Scale bar */}
          <g transform="translate(196, 836)" pointerEvents="none" className="mp-scale">
            <line x1="0" y1="0" x2="200" y2="0" className="mp-scale__bar" />
            <line x1="0" y1="-6" x2="0" y2="6" className="mp-scale__bar" />
            <line x1="100" y1="-4" x2="100" y2="4" className="mp-scale__bar mp-scale__bar--mid" />
            <line x1="200" y1="-6" x2="200" y2="6" className="mp-scale__bar" />
            <text x="0" y="20" className="mp-scale__label">0</text>
            <text x="100" y="20" textAnchor="middle" className="mp-scale__label">METRIC</text>
            <text x="200" y="20" textAnchor="end" className="mp-scale__label">3 KM</text>
          </g>

          {/* Signature */}
          <g className="mp-sign" pointerEvents="none">
            <text x="1560" y="826" textAnchor="end" className="mp-sign__name">SIERRA ESTATES</text>
            <text x="1560" y="844" textAnchor="end" className="mp-sign__sub">
              {model.live ? 'Live inventory · master registry' : 'Inventory unavailable · shape only'}
            </text>
          </g>
        </svg>
      </div>

      <div className="mp-controls">
        <button
          type="button"
          className={`mp-switch__btn${theme === 'light' ? ' is-on' : ''}`}
          aria-pressed={theme === 'light'}
          onClick={() => pickTheme('light')}
        >
          Alexandria
        </button>
        <button
          type="button"
          className={`mp-switch__btn${theme === 'dark' ? ' is-on' : ''}`}
          aria-pressed={theme === 'dark'}
          onClick={() => pickTheme('dark')}
        >
          Obsidian
        </button>
        {selectedCode ? (
          <button type="button" className="mp-switch__btn" onClick={() => setSelectedCode(null)}>
            كل الوحدات
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Registry codes are sometimes a raw row id; print the readable part. */
function shortCode(code: string): string {
  if (!code) return '—';
  const clean = code.trim();
  return clean.length > 18 ? `${clean.slice(0, 16)}…` : clean;
}

/** Flat-top hexagon, the shape the design puts at the centre. */
function hexagon(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
  }
  return `M${pts.join(' L')} Z`;
}
