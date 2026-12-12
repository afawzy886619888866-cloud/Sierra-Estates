'use client';

import { useEffect, useMemo, useState } from 'react';
import type { MasterplanModel, MasterplanRegion } from '@/lib/atlas/masterplan';
import { toPath } from '@/lib/atlas/masterplan';
import '@/app/site-styles/masterplan.css';

const money = (n: number) => (n > 0 ? `${Math.round(n).toLocaleString('en-US')}` : '—');

type Theme = 'light' | 'dark';

/** Rows the registry card prints. The reference card holds five. */
const REGISTRY_ROWS = 5;

/**
 * The drawn sheet, in the two systems the design pack names:
 *   light — Alexandria: paper ground, navy fabric, tan roads, serif headlines;
 *   dark  — Obsidian: near-black ground, cyan street glow, gold axes.
 *
 * The composition follows the reference master plan: the whole city inside the
 * frame, one continuous urban mass, the ring roads and axes drawn over it,
 * compound names set on their own regions, AUC at the centre, a compass and a
 * scale on the lower edge, and the unit registry card at the right.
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

  const active: MasterplanRegion | null = useMemo(
    () => model.regions.find((r) => r.code === (activeCode || selectedCode)) || null,
    [model.regions, activeCode, selectedCode]
  );

  const registry = useMemo(() => {
    if (!selectedCode) return model.registry;
    const region = model.regions.find((r) => r.code === selectedCode);
    if (!region) return model.registry;
    const own = model.registry.filter((u) => u.compound === region.nameEn);
    return own.length ? own : model.registry;
  }, [model.registry, model.regions, selectedCode]);

  const auc = model.landmarks.find((l) => l.id === 'auc') || null;
  const golden = model.landmarks.find((l) => l.id === 'golden-square') || null;
  const { width: W, height: H } = model.view;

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
            <radialGradient id="mp-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" className="mp-glow-inner" stopOpacity="0.30" />
              <stop offset="100%" className="mp-glow-outer" stopOpacity="0" />
            </radialGradient>
          </defs>

          <rect width={W} height={H} className="mp-ground" />
          <rect width={W} height={H} className="mp-streets" />
          <rect width={W} height={H} fill="url(#mp-streets-fine)" className="mp-streets mp-streets--fine" />

          {/* Ground fabric: one continuous tone under the whole plan. */}
          {model.fabric.map((shape, i) => (
            <path key={`fabric-${i}`} d={toPath(shape)} className="mp-fabric" />
          ))}

          {/* Compound regions */}
          {model.regions.map((region) => {
            const isActive = (activeCode || selectedCode) === region.code;
            const isSelected = selectedCode === region.code;
            return (
              <g
                key={region.code}
                className="mp-region"
                onMouseEnter={() => setActiveCode(region.code)}
                onMouseLeave={() => setActiveCode(null)}
                onClick={() => setSelectedCode(isSelected ? null : region.code)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setSelectedCode(isSelected ? null : region.code);
                }}
              >
                <path
                  d={toPath(region.points)}
                  className={`mp-shape${region.units > 0 ? '' : ' mp-shape--empty'}${isActive ? ' is-active' : ''}${isSelected ? ' is-selected' : ''}`}
                />
              </g>
            );
          })}

          {/* Arterial roads, drawn over the fabric like the reference */}
          {model.roads.map((road) => (
            <g key={road.id} className={road.major ? 'mp-road mp-road--major' : 'mp-road'}>
              <path d={road.path} fill="none" className="mp-road__casing" strokeWidth={road.major ? 24 : 13} strokeLinecap="round" strokeLinejoin="round" />
              <path d={road.path} fill="none" className="mp-road__core" strokeWidth={road.major ? 11 : 5} strokeLinecap="round" strokeLinejoin="round" />
              <path d={road.path} fill="none" className="mp-road__line" strokeWidth={road.major ? 2 : 1.2} strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ))}

          {model.roads.map((road) => (
            <text
              key={`lbl-${road.id}`}
              x={road.labelAt.x}
              y={road.labelAt.y}
              className="mp-road-label"
              textAnchor="middle"
              transform={road.labelAngle ? `rotate(${road.labelAngle} ${road.labelAt.x.toFixed(1)} ${road.labelAt.y.toFixed(1)})` : undefined}
            >
              {road.nameAr}
            </text>
          ))}

          {/* Region names, set on their own regions */}
          {model.labels.map((label) => {
            const isActive = (activeCode || selectedCode) === label.code;
            const big = !label.compact && label.units >= 800;
            return (
              <g key={`lbl-${label.code}`} className={`mp-label${isActive ? ' is-active' : ''}`} pointerEvents="none">
                <text x={label.x} y={label.y - 2} textAnchor="middle" className={`mp-label__en${big ? ' mp-label__en--big' : ''}`}>
                  {label.nameEn.toUpperCase()}
                </text>
                {label.compact ? (
                  <text x={label.x} y={label.y + 12} textAnchor="middle" className="mp-label__units">
                    {label.units.toLocaleString('en-US')} وحدة
                  </text>
                ) : (
                  <>
                    <text x={label.x} y={label.y + 12} textAnchor="middle" className="mp-label__ar">
                      {label.nameAr}
                    </text>
                    <text x={label.x} y={label.y + 25} textAnchor="middle" className="mp-label__units">
                      {label.units.toLocaleString('en-US')} وحدة
                    </text>
                  </>
                )}
              </g>
            );
          })}

          {/* AUC at the centre, as the reference draws it: a hexagon on the axis */}
          {auc ? (
            <g className="mp-auc" pointerEvents="none">
              <circle cx={auc.at.x} cy={auc.at.y} r="118" fill="url(#mp-glow)" />
              <ellipse cx={auc.at.x} cy={auc.at.y} rx="168" ry="150" className="mp-auc__ring" />
              <ellipse cx={auc.at.x} cy={auc.at.y} rx="262" ry="236" className="mp-auc__ring mp-auc__ring--outer" />
              <path d={hexagon(auc.at.x, auc.at.y, 54)} className="mp-auc__hex" />
              <text x={auc.at.x} y={auc.at.y - 2} textAnchor="middle" className="mp-auc__en">
                AUC
              </text>
              <text x={auc.at.x} y={auc.at.y + 16} textAnchor="middle" className="mp-auc__ar">
                الجامعة الأمريكية
              </text>
            </g>
          ) : null}

          {/* Golden Square callout — the dark reference's one floating card */}
          {golden && theme === 'dark' && inFrame(golden.at, model.view) ? (
            <g className="mp-golden" pointerEvents="none">
              <rect x={golden.at.x - 96} y={golden.at.y - 34} width="192" height="58" rx="6" className="mp-golden__box" />
              <text x={golden.at.x} y={golden.at.y - 10} textAnchor="middle" className="mp-golden__en">
                GOLDEN SQUARE
              </text>
              <text x={golden.at.x} y={golden.at.y + 12} textAnchor="middle" className="mp-golden__ar">
                المربع الذهبي
              </text>
              <line x1={golden.at.x} y1={golden.at.y + 24} x2={golden.at.x} y2={golden.at.y + 58} className="mp-golden__leader" />
            </g>
          ) : null}

          {/* Cities around the plan */}
          {model.edgeLabels
            .filter((l) => inFrame(l.at, model.view))
            .map((l) => (
              <g key={l.nameEn} className="mp-edge" pointerEvents="none">
                <text x={l.at.x} y={l.at.y} textAnchor="middle" className="mp-edge__en">
                  {l.nameEn.toUpperCase()}
                </text>
                <text x={l.at.x} y={l.at.y + 13} textAnchor="middle" className="mp-edge__ar">
                  {l.nameAr}
                </text>
              </g>
            ))}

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

          {/* Scale bar — 3 km across the same projection */}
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

/** A landmark only earns a callout when its point is actually on the sheet. */
function inFrame(p: { x: number; y: number }, view: { width: number; height: number }): boolean {
  return p.x > 110 && p.x < view.width - 110 && p.y > 70 && p.y < view.height - 70;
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

export type { MasterplanRegion };
