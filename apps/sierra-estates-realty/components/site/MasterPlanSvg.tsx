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
import { SHIELD_TIGHT } from '@/lib/brand';

type Look = { theme: 'light' | 'dark'; lang: 'en' | 'ar' };

const LAT0 = 30.2, LAT1 = 29.94, LON0 = 31.28, LON1 = 31.72;
const W = 1600;
const KM_LON = 111.32 * Math.cos((30.07 * Math.PI) / 180);
const H = Math.round((W * (LAT0 - LAT1) * 110.57) / ((LON1 - LON0) * KM_LON));
const px = (lon: number) => ((lon - LON0) / (LON1 - LON0)) * W;
const py = (lat: number) => ((LAT0 - lat) / (LAT0 - LAT1)) * H;

const PAL = {
  light: { bg: '#f2f6f9', land: '#f4f1ea', zone: '#1b2f4b', zoneOp: 0.9, grid: '#d7dee6', ink: '#1b2f4b', sub: '#5c6b7f', copper: '#c68b58', road: '#d9b48f', label: '#ffffff', panel: 'rgba(255,255,255,.92)' },
  dark: { bg: '#050c18', land: '#060e1c', zone: '#16355c', zoneOp: 0.95, grid: '#1a2c44', ink: '#eaf1f8', sub: '#9fb2c6', copper: '#d9a06c', road: '#8a6a4c', label: '#f4f8fc', panel: 'rgba(12,26,44,.92)' },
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
  const DK = look.theme === 'dark';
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
        <defs>
          <linearGradient id="mpZone" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={DK ? '#0f2a54' : '#152a52'} />
            <stop offset="1" stopColor={DK ? '#0b1f40' : '#2a4678'} />
          </linearGradient>
          <filter id="mpGlow" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="5" /></filter>
          <filter id="mpShadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="6" stdDeviation="9" floodColor="#0a1830" floodOpacity={DK ? 0.6 : 0.22} /></filter>
        </defs>
        <rect x={0} y={0} width={W} height={H} fill={p.land} />
        {DK && grid}
        {!DK && <path d={OSM_ROADS.primary} fill="none" stroke="#e4ddd0" strokeWidth={1.4} strokeLinecap="round" aria-hidden="true" />}
        <path d={OSM_RESIDENTIAL} fill="url(#mpZone)" fillOpacity={DK ? 0.92 : 0.97} stroke={DK ? '#1f4f86' : '#1b3260'} strokeWidth={DK ? 4 : 7} strokeLinejoin="round" aria-hidden="true" />
        <path d={OSM_GOLF} fill={DK ? '#1d4a3c' : '#cfe3d2'} fillOpacity={0.9} stroke={DK ? '#1d4a3c' : '#cfe3d2'} strokeWidth={4} strokeLinejoin="round" aria-hidden="true" />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {DK ? (
            <>
              <path d={OSM_ROADS.primary} stroke="#2bbbd8" strokeWidth={1.6} strokeOpacity={0.75} />
              <path d={OSM_ROADS.trunk} stroke="#e8b878" strokeWidth={7} strokeOpacity={0.3} filter="url(#mpGlow)" />
              <path d={OSM_ROADS.motorway} stroke="#e8b878" strokeWidth={10} strokeOpacity={0.32} filter="url(#mpGlow)" />
              <path d={OSM_ROADS.trunk} stroke="#f0cf9d" strokeWidth={3} />
              <path d={OSM_ROADS.motorway} stroke="#f6dcae" strokeWidth={4.4} />
            </>
          ) : (
            <>
              <path d={OSM_ROADS.primary} stroke="#d9c7ab" strokeWidth={2.2} strokeOpacity={0.9} />
              <path d={OSM_ROADS.trunk} stroke="#c9ae88" strokeWidth={7.5} />
              <path d={OSM_ROADS.trunk} stroke="#e6d3b6" strokeWidth={4.6} />
              <path d={OSM_ROADS.motorway} stroke="#c9ae88" strokeWidth={10.5} />
              <path d={OSM_ROADS.motorway} stroke="#ecdcc2" strokeWidth={7} />
            </>
          )}
        </g>
        <g fontFamily='Inter, "IBM Plex Sans Arabic", sans-serif' aria-hidden="true" textAnchor="middle">
          {OSM_PLACE_LABELS.slice(0, zl >= 2 ? 30 : 6).map((o) => (
            <text key={o.en} x={o.x} y={o.y} fontSize={fz(15)} letterSpacing={ar ? 0 : 2} fill={p.sub} fillOpacity={0.9} stroke={p.land} strokeWidth={2.5} paintOrder="stroke" style={{ textTransform: ar ? 'none' : 'uppercase' }}>{ar ? o.ar : o.en}</text>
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
        <g transform="translate(34 34)" filter="url(#mpShadow)">
          {DK ? (
            <>
              <rect width={W - 68} height={58} rx={12} fill="rgba(8,18,36,.9)" stroke="#2bbbd8" strokeOpacity={0.45} />
              <text x={24} y={39} fontSize={30} fill="#eaf1f8" style={{ fontFamily: 'Inter, "IBM Plex Sans Arabic", sans-serif' }}>{ar ? 'خريطة القاهرة الجديدة' : 'New Cairo Master Map'}</text>
              <text x={W - 92} y={40} textAnchor="end" fontSize={30} fill="#f0cf9d" style={{ fontFamily: '"IBM Plex Sans Arabic", Inter, sans-serif' }}>{ar ? 'المخطط العام للكمبوندات' : 'المخطط العام للقاهرة الجديدة'}</text>
            </>
          ) : (
            <>
              <rect width={640} height={104} rx={20} fill="rgba(255,255,255,.96)" stroke="#e2dccf" />
              <text x={ar ? 616 : 24} y={46} textAnchor={ar ? 'end' : 'start'} fontSize={ar ? 30 : 29} fontWeight={800} fill="#1b2f4b" style={{ fontFamily: 'Inter, "IBM Plex Sans Arabic", sans-serif' }}>{TITLE[look.lang][0]}</text>
              <text x={ar ? 616 : 24} y={84} textAnchor={ar ? 'end' : 'start'} fontSize={28} fill="#1b2f4b" style={{ fontFamily: '"IBM Plex Sans Arabic", Inter, sans-serif' }}>{ar ? 'NEW CAIRO & EASTERN EXPANSIONS' : TITLE.ar[0]}</text>
            </>
          )}
        </g>
        <g transform={`translate(${W - 434} ${DK ? 120 : 152})`} filter="url(#mpShadow)" fontFamily='Inter, "IBM Plex Sans Arabic", sans-serif'>
          <rect width={400} height={206} rx={16} fill={DK ? 'rgba(10,22,42,.92)' : 'rgba(255,255,255,.96)'} stroke={DK ? '#2bbbd8' : '#e2dccf'} strokeOpacity={DK ? 0.4 : 1} />
          <text x={22} y={42} fontSize={21} fontWeight={700} fill={p.ink}>{ar ? 'سجل الكمبوندات' : 'Compound registry'}</text>
          <text x={378} y={42} textAnchor="end" fontSize={17} fill={p.sub} style={{ fontFamily: '"IBM Plex Sans Arabic", Inter, sans-serif' }}>{ar ? 'Compound registry' : 'سجل الكمبوندات'}</text>
          <line x1={20} x2={380} y1={60} y2={60} stroke={p.grid} />
          {[
            [ar ? 'كمبوندات على الخريطة' : 'Compounds on map', items.length],
            [ar ? 'تم التحقق على خرائط جوجل' : 'Checked on Google Maps', items.filter((i) => i.checked).length],
            [ar ? 'موقع تقريبي' : 'Approximate location', items.filter((i) => !i.checked).length],
          ].map((r, i) => (
            <g key={i} transform={`translate(0 ${96 + i * 46})`}>
              <circle cx={30} cy={-6} r={7} fill={DK ? '#0c1a2c' : '#fff'} stroke={p.copper} strokeWidth={2} strokeDasharray={i === 2 ? '3 2.5' : undefined} />
              <text x={48} y={0} fontSize={16} fill={p.sub}>{r[0]}</text>
              <text x={378} y={2} textAnchor="end" fontSize={22} fontWeight={700} fill={p.ink}>{r[1]}</text>
              <line x1={20} x2={380} y1={18} y2={18} stroke={p.grid} strokeOpacity={0.7} />
            </g>
          ))}
        </g>
        <g transform={`translate(100 ${H - 150})`}>
          <circle r={62} fill={DK ? 'rgba(8,18,36,.55)' : 'rgba(255,255,255,.6)'} stroke={p.copper} strokeWidth={2} />
          <circle r={50} fill="none" stroke={p.copper} strokeWidth={0.8} />
          <path d="M0 -58 L9 -9 L58 0 L9 9 L0 58 L-9 9 L-58 0 L-9 -9 Z" fill={p.copper} fillOpacity={0.9} />
          <path d="M0 -42 L5 -5 L42 0 L5 5 L0 42 L-5 5 L-42 0 L-5 -5 Z" fill={DK ? '#0c1a2c' : '#1b2f4b'} transform="rotate(45)" />
          <text y={-70} textAnchor="middle" fontSize={17} fontWeight={700} fill={p.ink}>{ar ? 'ش' : 'N'}</text>
          <text y={82} textAnchor="middle" fontSize={15} fill={p.sub}>{ar ? 'ج' : 'S'}</text>
          <text x={-76} y={5} textAnchor="middle" fontSize={15} fill={p.sub}>{ar ? 'غ' : 'W'}</text>
          <text x={76} y={5} textAnchor="middle" fontSize={15} fill={p.sub}>{ar ? 'ق' : 'E'}</text>
        </g>
        <g transform={`translate(34 ${H - 34})`} fill={p.ink} fontSize={13} fontFamily="Inter, sans-serif">
          <line x1={0} x2={km(5)} y1={0} y2={0} stroke={p.ink} strokeWidth={3} />
          <line x1={0} x2={0} y1={-6} y2={6} stroke={p.ink} strokeWidth={2} />
          <line x1={km(5)} x2={km(5)} y1={-6} y2={6} stroke={p.ink} strokeWidth={2} />
          <text x={0} y={-12} letterSpacing={2}>0</text>
          <text x={km(5) / 2} y={-12} textAnchor="middle" letterSpacing={3}>{ar ? 'مقياس' : 'METRIC'}</text>
          <text x={km(5)} y={-12} textAnchor="end">{ar ? '٥ كم' : '5 KM'}</text>
        </g>
        <g transform={`translate(${W - 180} ${H - 76})`} fontFamily="Inter, sans-serif">
          <image href={SHIELD_TIGHT} x={0} y={0} width={46} height={46} />
          <text x={58} y={20} fontSize={19} fontWeight={800} letterSpacing={2} fill={p.ink}>SIERRA</text>
          <text x={58} y={38} fontSize={11} letterSpacing={4} fill={p.sub}>ESTATES</text>
        </g>
        <text x={W / 2} y={H - 10} textAnchor="middle" fontSize={11} fill={p.sub}>{OSM_ATTRIBUTION} · Google Maps checked points</text>
      </svg>
    </section>
  );
}
