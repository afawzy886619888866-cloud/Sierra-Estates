'use client';

import { useMemo, useState } from 'react';
import type { MasterplanModel, MasterplanRegion } from '@/lib/atlas/masterplan';
import { toPath } from '@/lib/atlas/masterplan';
import '@/app/site-styles/masterplan.css';

const money = (n: number) =>
  n > 0 ? `${Math.round(n).toLocaleString('en-US')}` : '—';

const tierLabel = (t: number) =>
  t === 1 ? 'ملاك متاح' : t === 2 ? 'بروكر مميز' : t === 3 ? 'الباقي' : 'غير متاح';

export default function MasterplanAtlas({ model }: { model: MasterplanModel }) {
  const [activeCode, setActiveCode] = useState<string | null>(null);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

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

  // Labels arrive pre-placed and collision-free from the model.

  return (
    <div className="mp-root">
      <header className="mp-head">
        <div>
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
      </header>

      <div className="mp-body">
        <div className="mp-canvas">
          <svg
            viewBox={`0 0 ${model.view.width} ${model.view.height}`}
            role="img"
            aria-label="مخطط القاهرة الجديدة والتوسعات الشرقية"
            className="mp-svg"
            preserveAspectRatio="xMidYMid slice"
          >
            <defs>
              <pattern id="mp-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M40 0H0V40" fill="none" stroke="#E4DCCB" strokeWidth="0.6" />
              </pattern>
              <radialGradient id="mp-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#C9A84C" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#C9A84C" stopOpacity="0" />
              </radialGradient>
            </defs>

            <rect width={model.view.width} height={model.view.height} fill="#F7F2E7" />
            <rect width={model.view.width} height={model.view.height} fill="url(#mp-grid)" opacity="0.5" />

            {/* Ground fabric: one solid tone under every compound, built from
                the compound shapes themselves so it follows the parcels and
                fills the ground between neighbours. */}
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
                    if (e.key === 'Enter' || e.key === ' ') setSelectedCode(region.code);
                  }}
                >
                  <path
                    d={toPath(region.points)}
                    className={`mp-shape${region.units > 0 ? '' : ' mp-shape--empty'}${isActive ? ' is-active' : ''}${isSelected ? ' is-selected' : ''}`}
                  />
                </g>
              );
            })}

            {/* Arterial roads, drawn over the fabric, under the labels */}
            {model.roads.map((road) => (
              <g key={road.id}>
                <path
                  d={road.path}
                  fill="none"
                  stroke="#E7D6AE"
                  strokeWidth={road.major ? 22 : 13}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.75"
                />
                <path
                  d={road.path}
                  fill="none"
                  stroke="#C9A84C"
                  strokeWidth={road.major ? 9 : 5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={road.path}
                  fill="none"
                  stroke="#F1E3C4"
                  strokeWidth={road.major ? 2.4 : 1.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.9"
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
              >
                {road.nameAr}
              </text>
            ))}

            {/* Labels last, so they sit above every shape */}
            {model.labels.map((label) => {
              const isActive = (activeCode || selectedCode) === label.code;
              return (
                <g key={`lbl-${label.code}`} className={`mp-label${isActive ? ' is-active' : ''}`} pointerEvents="none">
                  <text x={label.x} y={label.y - 4} textAnchor="middle" className="mp-label__en">
                    {label.nameEn.toUpperCase()}
                  </text>
                  <text x={label.x} y={label.y + 13} textAnchor="middle" className="mp-label__ar">
                    {label.nameAr}
                  </text>
                  <text x={label.x} y={label.y + 28} textAnchor="middle" className="mp-label__units">
                    {label.units.toLocaleString('en-US')} وحدة
                  </text>
                </g>
              );
            })}

            {/* Landmarks */}
            {model.landmarks.map((l) => (
              <g key={l.id} className="mp-landmark" pointerEvents="none">
                <circle cx={l.at.x} cy={l.at.y} r="6" />
                <text x={l.at.x + 10} y={l.at.y + 4} className="mp-landmark__label">
                  {l.nameAr}
                </text>
              </g>
            ))}

            {/* Compass rose */}
            <g transform="translate(120, 780)" className="mp-compass" pointerEvents="none">
              <circle r="52" fill="none" stroke="#C9A84C" strokeWidth="1" opacity="0.6" />
              <circle r="38" fill="none" stroke="#C9A84C" strokeWidth="0.6" opacity="0.4" />
              <path d="M0,-46 L9,0 L0,46 L-9,0 Z" fill="#1B2F4B" opacity="0.9" />
              <path d="M-46,0 L0,-8 L46,0 L0,8 Z" fill="#1B2F4B" opacity="0.45" />
              <text x="0" y="-58" textAnchor="middle" className="mp-compass__n">N</text>
              <text x="0" y="72" textAnchor="middle" className="mp-compass__s">S</text>
              <text x="-66" y="4" textAnchor="middle" className="mp-compass__s">W</text>
              <text x="66" y="4" textAnchor="middle" className="mp-compass__s">E</text>
            </g>

            {/* Scale bar — 3 km across the same projection */}
            <g transform="translate(240, 830)" pointerEvents="none" className="mp-scale">
              <line x1="0" y1="0" x2="220" y2="0" stroke="#1B2F4B" strokeWidth="2" />
              <line x1="0" y1="-6" x2="0" y2="6" stroke="#1B2F4B" strokeWidth="2" />
              <line x1="110" y1="-4" x2="110" y2="4" stroke="#1B2F4B" strokeWidth="1.4" />
              <line x1="220" y1="-6" x2="220" y2="6" stroke="#1B2F4B" strokeWidth="2" />
              <text x="0" y="20" className="mp-scale__label">0</text>
              <text x="110" y="20" textAnchor="middle" className="mp-scale__label">1.5</text>
              <text x="220" y="20" textAnchor="end" className="mp-scale__label">3 KM</text>
            </g>
          </svg>

          <div className="mp-legend">
            <span><i className="mp-dot mp-dot--live" /> كومباوند بمخزون</span>
            <span><i className="mp-dot mp-dot--empty" /> بلا مخزون</span>
            <span><i className="mp-dot mp-dot--pin" /> منطقة مرسومة من الإحداثيات</span>
            <span><i className="mp-dot mp-dot--road" /> محور مروري</span>
          </div>
        </div>

        <aside className="mp-panel">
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

export type { MasterplanRegion };
