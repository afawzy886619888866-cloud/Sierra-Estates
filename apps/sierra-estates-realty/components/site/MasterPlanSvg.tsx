'use client';

/**
 * Master plan, vector edition. Drawn from real compound coordinates (HZDATA.compounds),
 * so it stays sharp at any zoom. Four looks: light/dark x English/Arabic.
 * No road geometry or unit data is invented: only compound points, the scale bar and
 * a compass. Points not yet checked against Google Maps are drawn dashed.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HZDATA } from '@/lib/site/data';
import { GOOGLE_CHECKED_COMPOUNDS } from '@/lib/site/map-verified';
import { OSM_ROADS, OSM_RESIDENTIAL, OSM_GOLF, OSM_ATTRIBUTION, OSM_ROAD_LABELS, OSM_PLACE_LABELS } from '@/lib/site/osm-roads';
import { useSite } from '@/lib/site/SiteContext';

type Look = { theme: 'light' | 'dark'; lang: 'en' | 'ar' };

const LAT0 = 30.2, LAT1 = 29.94, LON0 = 31.28, LON1 = 31.72;
const W = 1600;
const KM_LON = 111.32 * Math.cos((30.07 * Math.PI) / 180);
const H = Math.round((W * (LAT0 - LAT1) * 110.57) / ((LON1 - LON0) * KM_LON));
const px = (lon: number) => ((lon - LON0) / (LON1 - LON0)) * W;
const py = (lat: number) => ((LAT0 - lat) / (LAT0 - LAT1)) * H;

const PAL = {
  light: { bg: '#f2f6f9', land: '#fbfaf6', zone: '#1b2f4b', zoneOp: 0.9, grid: '#d7dee6', ink: '#1b2f4b', sub: '#5c6b7f', copper: '#c68b58', road: '#d9b48f', label: '#ffffff', panel: 'rgba(255,255,255,.92)' },
  dark: { bg: '#07101c', land: '#0c1a2c', zone: '#16355c', zoneOp: 0.95, grid: '#1a2c44', ink: '#eaf1f8', sub: '#9fb2c6', copper: '#d9a06c', road: '#8a6a4c', label: '#f4f8fc', panel: 'rgba(12,26,44,.92)' },
} as const;

const TITLE = {
  en: ['NEW CAIRO & EASTERN EXPANSIONS', 'Compound master plan'],
  ar: ['القاهرة الجديدة وامتداداتها الشرقية', 'المخطط العام للكمبوندات'],
};

export default function MasterPlanSvg() {
  const { theme: siteTheme, isAr } = useSite();
  const [look, setLook] = useState<Look>({ theme: siteTheme === 'dark' ? 'dark' : 'light', lang: isAr ? 'ar' : 'en' });
  const [vb, setVb] = useState({ x: 0, y: 0, w: W, h: H });
  useEffect(() => { if (typeof window !== 'undefined' && /[?&](theme|lang)=/.test(window.location.search)) return; setLook({ theme: siteTheme === 'dark' ? 'dark' : 'light', lang: isAr ? 'ar' : 'en' }); }, [siteTheme, isAr]);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const p = PAL[look.theme];
  const ar = look.lang === 'ar';
  const zl = W / vb.w;
  const fz = (n: number) => n / Math.pow(zl, 0.7);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get('theme'), l = q.get('lang');
    if (t || l) setLook((o) => ({ theme: t === 'dark' ? 'dark' : t === 'light' ? 'light' : o.theme, lang: l === 'ar' ? 'ar' : l === 'en' ? 'en' : o.lang }));
  }, []);

  const items = useMemo(
    () =>
      (HZDATA.compounds as any[])
        .filter((c) => c.c && c.c[0] > LAT1 && c.c[0] < LAT0 && c.c[1] > LON0 && c.c[1] < LON1)
        .map((c) => ({
          id: c.id as number,
          name: ar ? ((HZDATA as any).compoundNamesAr?.[c.n] ?? c.n) : (c.n as string),
          x: px(c.c[1]),
          y: py(c.c[0]),
          r: 16 + Math.min(14, Math.max(0, (Number(c.ai) - 8) * 9)),
          checked: GOOGLE_CHECKED_COMPOUNDS.has(c.n),
        })),
    [ar],
  );

  const zoom = (f: number, cx?: number, cy?: number) =>
    setVb((v) => {
      const nw = Math.min(W, Math.max(W / 14, v.w * f));
      const nh = (nw * H) / W;
      const fx = cx ?? v.x + v.w / 2, fy = cy ?? v.y + v.h / 2;
      const x = Math.min(W - nw, Math.max(0, fx - ((fx - v.x) / v.w) * nw));
      const y = Math.min(H - nh, Math.max(0, fy - ((fy - v.y) / v.h) * nh));
      return { x, y, w: nw, h: nh };
    });

  const toSvg = (e: React.MouseEvent | React.WheelEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: vb.x + ((e.clientX - r.left) / r.width) * vb.w, y: vb.y + ((e.clientY - r.top) / r.height) * vb.h };
  };
  const km = (k: number) => (k / KM_LON) * ((LON1 - LON0) ? W / (LON1 - LON0) : 1);
  const grid: React.ReactNode[] = [];
  for (let lon = 31.3; lon < LON1; lon += 0.05) grid.push(<line key={`v${lon}`} x1={px(lon)} x2={px(lon)} y1={0} y2={H} stroke={p.grid} strokeWidth={1} />);
  for (let lat = 29.95; lat < LAT0; lat += 0.05) grid.push(<line key={`h${lat}`} y1={py(lat)} y2={py(lat)} x1={0} x2={W} stroke={p.grid} strokeWidth={1} />);

  const btn = (active: boolean): React.CSSProperties => ({
    padding: '8px 16px', borderRadius: 999, fontSize: 11, letterSpacing: '.14em', textTransform: 'uppercase', cursor: 'pointer',
    border: `1px solid ${active ? '#c68b58' : '#dce1ea'}`, background: active ? '#c68b58' : '#fff', color: active ? '#fff' : '#1b2f4b', fontWeight: 600,
  });

  return (
    <section className="wrap" style={{ padding: '32px 0' }} data-testid="master-plan-svg" dir={ar ? 'rtl' : 'ltr'}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <button style={btn(look.theme === 'light')} onClick={() => setLook((l) => ({ ...l, theme: 'light' }))}>{ar ? 'فاتح' : 'Light'}</button>
        <button style={btn(look.theme === 'dark')} onClick={() => setLook((l) => ({ ...l, theme: 'dark' }))}>{ar ? 'داكن' : 'Dark'}</button>
        <button style={btn(look.lang === 'en')} onClick={() => setLook((l) => ({ ...l, lang: 'en' }))}>English</button>
        <button style={btn(look.lang === 'ar')} onClick={() => setLook((l) => ({ ...l, lang: 'ar' }))}>العربية</button>
        <span style={{ marginInlineStart: 'auto', display: 'flex', gap: 6 }}>
          <button style={btn(false)} onClick={() => zoom(0.7)} aria-label="Zoom in">+</button>
          <button style={btn(false)} onClick={() => zoom(1 / 0.7)} aria-label="Zoom out">−</button>
          <button style={btn(false)} onClick={() => setVb({ x: 0, y: 0, w: W, h: H })}>{ar ? 'إعادة' : 'Reset'}</button>
        </span>
      </div>
      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        style={{ width: '100%', height: 'auto', borderRadius: 24, border: `1px solid ${look.theme === 'dark' ? '#1a2c44' : '#dce1ea'}`, background: p.bg, direction: 'ltr', touchAction: 'none', cursor: drag.current ? 'grabbing' : 'grab' }}
        role="img"
        aria-label={TITLE[look.lang][0]}
        onWheel={(e) => { e.preventDefault(); const c = toSvg(e); zoom(e.deltaY < 0 ? 0.85 : 1 / 0.85, c.x, c.y); }}
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, vx: vb.x, vy: vb.y }; }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const r = svgRef.current!.getBoundingClientRect();
          const dx = ((e.clientX - drag.current.x) / r.width) * vb.w, dy = ((e.clientY - drag.current.y) / r.height) * vb.h;
          setVb((v) => ({ ...v, x: Math.min(W - v.w, Math.max(0, drag.current!.vx - dx)), y: Math.min(H - v.h, Math.max(0, drag.current!.vy - dy)) }));
        }}
        onPointerUp={() => { drag.current = null; }}
      >
        <rect x={0} y={0} width={W} height={H} fill={p.land} />
        {grid}
        <path d={OSM_RESIDENTIAL} fill={p.zone} fillOpacity={look.theme === 'dark' ? 0.55 : 0.82} stroke={p.zone} strokeWidth={0.6} aria-hidden="true" />
        <path d={OSM_GOLF} fill={look.theme === 'dark' ? '#1d4a3c' : '#cfe3d2'} fillOpacity={0.9} aria-hidden="true" />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={OSM_ROADS.primary} stroke={p.road} strokeWidth={1.2} strokeOpacity={0.75} />
          <path d={OSM_ROADS.trunk} stroke={p.road} strokeWidth={2.4} />
          <path d={OSM_ROADS.motorway} stroke={p.copper} strokeWidth={3.4} />
        </g>
        <g fontFamily='Inter, "IBM Plex Sans Arabic", sans-serif' aria-hidden="true" textAnchor="middle">
          {OSM_PLACE_LABELS.slice(0, zl >= 2 ? 30 : 6).map((o) => (
            <text key={o.en} x={o.x} y={o.y} fontSize={fz(15)} letterSpacing={ar ? 0 : 2} fill={p.sub} fillOpacity={0.85} stroke={p.land} strokeWidth={2} paintOrder="stroke" style={{ textTransform: ar ? 'none' : 'uppercase' }}>{ar ? o.ar : o.en}</text>
          ))}
          {zl >= 1.4 && OSM_ROAD_LABELS.slice(0, zl >= 2.5 ? 14 : 6).map((o) => (
            <text key={o.en} transform={`translate(${o.x} ${o.y}) rotate(${o.a})`} fontSize={fz(11)} fontStyle="italic" fill={p.copper} stroke={p.land} strokeWidth={3} paintOrder="stroke">{ar ? o.ar : o.en}</text>
          ))}
        </g>
        {items.map((c) => (
          <g key={c.id}>
            <circle cx={c.x} cy={c.y} r={c.r} fill={look.theme === 'dark' ? '#0c1a2c' : '#ffffff'} fillOpacity={0.88} stroke={p.copper} strokeWidth={2.4} strokeDasharray={c.checked ? undefined : '5 4'} />
            <circle cx={c.x} cy={c.y} r={3.2} fill={p.copper} />
            {(zl >= 3 || (zl >= 1.6 && c.r >= 22) || c.r >= 28) && <text x={c.x} y={c.y - c.r - 6} textAnchor="middle" fontSize={fz(13)} fontWeight={600} fill={p.ink} stroke={p.land} strokeWidth={3} paintOrder="stroke" style={{ fontFamily: 'Inter, "IBM Plex Sans Arabic", sans-serif' }}>{c.name}</text>}
          </g>
        ))}
        <g transform="translate(34 34)">
          <rect width={430} height={74} rx={14} fill={p.panel} stroke={p.grid} />
          <text x={ar ? 414 : 16} y={30} textAnchor={ar ? 'end' : 'start'} fontSize={18} fontWeight={700} fill={p.ink} style={{ fontFamily: 'Inter, "IBM Plex Sans Arabic", sans-serif' }}>{TITLE[look.lang][0]}</text>
          <text x={ar ? 414 : 16} y={56} textAnchor={ar ? 'end' : 'start'} fontSize={14} fill={p.sub} style={{ fontFamily: 'Inter, "IBM Plex Sans Arabic", sans-serif' }}>{TITLE[look.lang][1]}</text>
        </g>
        <g transform={`translate(${W - 90} ${H - 96})`} fill="none" stroke={p.copper} strokeWidth={2}>
          <circle r={34} cx={0} cy={0} />
          <path d="M0 -30 L7 0 L0 30 L-7 0 Z" fill={p.copper} />
          <text x={0} y={-40} textAnchor="middle" fontSize={14} fontWeight={700} fill={p.ink} stroke="none">{ar ? 'ش' : 'N'}</text>
        </g>
        <text x={W - 20} y={H - 12} textAnchor="end" fontSize={11} fill={p.sub}>{OSM_ATTRIBUTION} · Google Maps checked points</text>
        <g transform={`translate(34 ${H - 48})`}>
          <line x1={0} x2={km(5)} y1={0} y2={0} stroke={p.ink} strokeWidth={3} />
          <line x1={0} x2={0} y1={-6} y2={6} stroke={p.ink} strokeWidth={2} />
          <line x1={km(5)} x2={km(5)} y1={-6} y2={6} stroke={p.ink} strokeWidth={2} />
          <text x={km(5) + 10} y={5} fontSize={13} fill={p.ink}>{ar ? '٥ كم' : '5 km'}</text>
        </g>
        <g transform={`translate(${W - 330} 34)`} fontSize={12} fill={p.sub}>
          <rect width={296} height={46} rx={12} fill={p.panel} stroke={p.grid} />
          <circle cx={22} cy={23} r={8} fill={look.theme === 'dark' ? '#0c1a2c' : '#fff'} stroke={p.copper} strokeWidth={2} />
          <text x={38} y={27}>{ar ? 'موقع تم التحقق منه على خرائط جوجل' : 'Checked on Google Maps'}</text>
        </g>
        <g transform={`translate(${W - 330} 88)`} fontSize={12} fill={p.sub}>
          <rect width={296} height={46} rx={12} fill={p.panel} stroke={p.grid} />
          <circle cx={22} cy={23} r={8} fill={look.theme === 'dark' ? '#0c1a2c' : '#fff'} stroke={p.copper} strokeWidth={2} strokeDasharray="4 3" />
          <text x={38} y={27}>{ar ? 'موقع تقريبي' : 'Approximate location'}</text>
        </g>
      </svg>
    </section>
  );
}
