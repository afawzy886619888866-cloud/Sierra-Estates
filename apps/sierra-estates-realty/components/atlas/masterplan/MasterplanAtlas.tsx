'use client';

import { useEffect, useMemo, useState } from 'react';
import type { MasterplanModel, MasterplanRegion } from '@/lib/atlas/masterplan';
import { toPath } from '@/lib/atlas/masterplan';
import '@/app/site-styles/masterplan.css';

const money = (n: number) =>
  n > 0 ? `${Math.round(n).toLocaleString('en-US')}` : '—';

type Theme = 'light' | 'dark';

/**
 * The drawn sheet, in the two systems the design pack names:
 *   light — Alexandria: serif headlines, tonal paper, no hairline borders;
 *   dark  — Obsidian: zinc surfaces, violet interaction, border separation.
 * Both are the same model and the same live numbers; only the tokens differ.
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

  const active = useMemo(
    () => model.regions.find((r) => r.code === (activeCode || selectedCode)) || null,
    [model.regions, activeCode, selectedCode]
  );

  const registry = useMemo(() => {
    if (!selectedCode) return model.registry;
    const region = model.regions.find((r) => r.code === selectedCode);
    if (!region) return model.registry;
    return model.registry.filter((u) => u.compound === region.nameEn);
  }, [model.registry, model.regions, selectedCode]);

  const auc = model.landmarks.find((l) => l.id === 'auc') || null;
  const golden = model.landmarks.find((l) => l.id === 'golden-square') || null;

  return (
    <div className={`mp-root mp-root--${theme}`}>
      <header className="mp-head">
        <div className="mp-head__titles">
          <p className="mp-eyebrow">
            {theme === 'dark' ? 'New Cairo Master Map' : 'Sierra Estates · Master Registry'}
          </p>
          <h1 className="mp-title">نيو كايرو والتوسعات الشرقية</h1>
          <p className="mp-sub">New Cairo &amp; Eastern Expansions · Master Plan</p>
        </div>

        <dl className="mp-stats">
          <div>
            <dt>وحدة</dt>
            <dd>{model.totals.units.toLocaleString('en-US')}</dd>
          </div>
          <div>
            <dt>كومباوند</dt>
            <dd>{model.totals.compounds}</dd>
          </div>
          <div>
            <dt>بالصور</dt>
            <dd>{model.totals.withPhotos.toLocaleString('en-US')}</dd>
          </div>
        </dl>

        <div className="mp-switch" role="group" aria-label="مظهر الخريطة">
          <button
            type="button"
            className={`mp-switch__btn${theme === 'light' ? ' is-on' : ''}`}
            aria-pressed={theme === 'light'}
            onClick={() => pickTheme('light')}
          >
            <span className="mp-switch__name">فاتح</span>
            <span className="mp-switch__system">Alexandria</span>
          </button>
          <button
            type="button"
            className={`mp-switch__btn${theme === 'dark' ? ' is-on' : ''}`}
            aria-pressed={theme === 'dark'}
            onClick={() => pickTheme('dark')}
          >
            <span className="mp-switch__name">داكن</span>
            <span className="mp-switch__system">Obsidian</span>
          </button>
        </div>
      </header>

      <div className="mp-body">
        <div className="mp-canvas">
          <svg
            viewBox={`0 0 ${model.view.width} ${model.view.height}`}
            role="img"
            aria-label="مخطط القاهرة الجديدة والتوسعات الشرقية"
            className="mp-svg"
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <pattern id="mp-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M40 0H0V40" fill="none" className="mp-grid-line" strokeWidth="0.6" />
              </pattern>
              {/* Street texture. The design's background is a dense real street
                  grid; our data has no street network behind the compounds, so
                  this is a drawn texture, not a claim about streets on the ground. */}
              <pattern id="mp-streets" width="18" height="18" patternUnits="userSpaceOnUse">
                <path d="M0 5H18M5 0V18" fill="none" className="mp-street-line" strokeWidth="0.6" />
                <path d="M0 13H18" fill="none" className="mp-street-line mp-street-line--fine" strokeWidth="0.4" />
              </pattern>
              <radialGradient id="mp-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" className="mp-glow-inner" stopOpacity="0.30" />
                <stop offset="100%" className="mp-glow-outer" stopOpacity="0" />
              </radialGradient>
            </defs>

            <rect width={model.view.width} height={model.view.height} className="mp-ground" />
            <rect width={model.view.width} height={model.view.height} className="mp-streets" />
            <rect width={model.view.width} height={model.view.height} fill="url(#mp-grid)" className="mp-grid" />

            {/* Ground fabric: one solid tone under every compound. */}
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

            {/* Arterial roads: a gold casing with a pale core, drawn over the fabric. */}
            {model.roads.map((road) => (
              <g key={road.id} className={road.major ? 'mp-road mp-road--major' : 'mp-road'}>
                <path
                  d={road.path}
                  fill="none"
                  className="mp-road__casing"
                  strokeWidth={road.major ? 20 : 12}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={road.path}
                  fill="none"
                  className="mp-road__core"
                  strokeWidth={road.major ? 9 : 5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={road.path}
                  fill="none"
                  className="mp-road__line"
                  strokeWidth={road.major ? 2.4 : 1.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            ))}

            {model.roads.map((road) => (
              <text
                key={`lbl-${road.id}`}
                x={road.labelAt.x}
                y={road.labelAt.y}
                className="mp-road-label"
                textAnchor="middle"
                transform={
                  road.labelAngle
                    ? `rotate(${road.labelAngle} ${road.labelAt.x.toFixed(1)} ${road.labelAt.y.toFixed(1)})`
                    : undefined
                }
              >
                {road.nameAr}
              </text>
            ))}

            {/* Region names, placed on their own regions */}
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

            {/* AUC at the centre, as the design draws it: a hexagon on the axis. */}
            {auc ? (
              <g className="mp-auc" pointerEvents="none">
                <circle cx={auc.at.x} cy={auc.at.y} r="118" fill="url(#mp-glow)" />
                <ellipse cx={auc.at.x} cy={auc.at.y} rx="168" ry="150" className="mp-auc__ring mp-auc__ring--outer" />
                <ellipse cx={auc.at.x} cy={auc.at.y} rx="262" ry="236" className="mp-auc__ring mp-auc__ring--outer" />
                <circle cx={auc.at.x} cy={auc.at.y} r="62" className="mp-auc__ring" />
                <path
                  d={hexagon(auc.at.x, auc.at.y, 54)}
                  className="mp-auc__hex"
                />
                <text x={auc.at.x} y={auc.at.y - 4} textAnchor="middle" className="mp-auc__en">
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
                <line
                  x1={golden.at.x}
                  y1={golden.at.y + 24}
                  x2={golden.at.x}
                  y2={golden.at.y + 58}
                  className="mp-golden__leader"
                />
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

            {/* Compass rose */}
            <g transform="translate(104, 748)" className="mp-compass" pointerEvents="none">
              <circle r="52" className="mp-compass__ring" />
              <circle r="38" className="mp-compass__ring mp-compass__ring--inner" />
              <path d="M0,-46 L9,0 L0,46 L-9,0 Z" className="mp-compass__needle" />
              <path d="M-46,0 L0,-8 L46,0 L0,8 Z" className="mp-compass__cross" />
              <text x="0" y="-58" textAnchor="middle" className="mp-compass__n">N</text>
              <text x="0" y="72" textAnchor="middle" className="mp-compass__s">S</text>
              <text x="-66" y="4" textAnchor="middle" className="mp-compass__s">W</text>
              <text x="66" y="4" textAnchor="middle" className="mp-compass__s">E</text>
            </g>

            {/* Scale bar — 3 km across the same projection */}
            <g transform="translate(226, 826)" pointerEvents="none" className="mp-scale">
              <line x1="0" y1="0" x2="220" y2="0" className="mp-scale__bar" />
              <line x1="0" y1="-6" x2="0" y2="6" className="mp-scale__bar" />
              <line x1="110" y1="-4" x2="110" y2="4" className="mp-scale__bar mp-scale__bar--mid" />
              <line x1="220" y1="-6" x2="220" y2="6" className="mp-scale__bar" />
              <text x="0" y="20" className="mp-scale__label">0</text>
              <text x="110" y="20" textAnchor="middle" className="mp-scale__label">1.5</text>
              <text x="220" y="20" textAnchor="end" className="mp-scale__label">3 KM</text>
            </g>
          </svg>
        </div>

        <aside className="mp-panel">
          <div className="mp-card">
            {active ? (
              <div className="mp-panel__active">
                <p className="mp-kicker">{active.developer || active.nameEn}</p>
                <h2>{active.nameAr}</h2>
                <p className="mp-panel__en">{active.nameEn}</p>
                <dl>
                  <div><dt>المخزون</dt><dd>{active.units.toLocaleString('en-US')}</dd></div>
                  <div><dt>إيجار / بيع</dt><dd>{active.rent.toLocaleString('en-US')} / {active.sale.toLocaleString('en-US')}</dd></div>
                  {active.medianSale > 0 ? <div><dt>وسيط البيع</dt><dd>{money(active.medianSale)} ج.م</dd></div> : null}
                  {active.medianRent > 0 ? <div><dt>وسيط الإيجار</dt><dd>{money(active.medianRent)} / شهر</dd></div> : null}
                  <div><dt>الترتيب</dt><dd>{active.tiers[1]} ملاك · {active.tiers[2]} بروكر مميز · {active.tiers[3] + active.tiers[4]} الباقي</dd></div>
                </dl>
                {selectedCode ? (
                  <button type="button" className="mp-reset" onClick={() => setSelectedCode(null)}>
                    عرض كل الوحدات
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="mp-panel__active">
                <p className="mp-kicker">Sierra Estates · Master Registry</p>
                <h2>سجل الوحدات</h2>
                <p className="mp-panel__en">مرّر على كومباوند لعرض أرقامه، واضغط لتضييق السجل عليه</p>
              </div>
            )}

            <div className="mp-registry">
              <div className="mp-registry__head">
                <span>كود</span>
                <span>النوع</span>
                <span>المساحة</span>
                <span>السعر</span>
              </div>
              <ul>
                {registry.map((u) => (
                  <li key={`${u.compound}-${u.code}`}>
                    <span className="mp-code" title={u.code}>
                      <i className={`mp-tier mp-tier--${u.tier}`} aria-hidden />
                      {u.code}
                    </span>
                    <span className="mp-type">{u.bedrooms ? `${u.bedrooms} غرف` : u.dealType === 'rent' ? 'إيجار' : 'بيع'}</span>
                    <span className="mp-bua">{u.areaSqm ? `${Math.round(u.areaSqm)} م²` : '—'}</span>
                    <span className="mp-price">{u.price > 0 ? money(u.price) : 'بالسؤال'}</span>
                  </li>
                ))}
              </ul>
              {registry.length === 0 ? <p className="mp-empty">لا توجد وحدات في هذا الكومباوند.</p> : null}
            </div>

            <div className="mp-key">
              <span><i className="mp-dot mp-dot--live" /> كومباوند بمخزون</span>
              <span><i className="mp-dot mp-dot--empty" /> بلا مخزون</span>
              <span><i className="mp-dot mp-dot--road" /> محور مروري</span>
              <span><i className="mp-dot mp-dot--landmark" /> علامة مميزة</span>
            </div>
          </div>

          <p className="mp-foot">
            {model.live
              ? `مقروء من قاعدة البيانات مباشرة${model.generatedAt ? ` · ${new Date(model.generatedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}`
              : 'تعذّر قراءة المخزون الآن — الشكل فقط'}
          </p>
        </aside>
      </div>
    </div>
  );
}

/** A landmark only earns a callout when its point is actually on the sheet. */
function inFrame(p: { x: number; y: number }, view: { width: number; height: number }): boolean {
  return p.x > 110 && p.x < view.width - 110 && p.y > 70 && p.y < view.height - 70;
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
