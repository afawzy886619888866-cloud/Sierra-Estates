'use client';

import { useEffect, useRef, useState } from 'react';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';

/**
 * Schematic master plan: the owner's own concept artwork (Stitch mock-up) in light and dark,
 * zoomable. It is a diagram, NOT survey geography, and no compound pins sit on it. The mock-up's
 * sample "Unit Registry" panel (fake unit codes and prices) is covered by a card with real counts.
 * Brokerage, broker and unit figures are the owner's stated figures (Dec 4, 2026).
 */
type Look = { theme: 'light' | 'dark'; lang: 'en' | 'ar' };
const BOX = {
  light: { x: 76.6, y: 39.6, w: 22, h: 30.2 },
  dark: { x: 80.4, y: 39.6, w: 18.4, h: 22 },
} as const;
const T = {
  en: { title: 'Schematic master plan', note: 'Illustrative diagram, not survey geography. Compound pins are on the live map below.', reg: 'Registry', rows: ['Compounds mapped', 'Brokerage companies', 'Freelance brokers', 'Units, Fifth Settlement'], vals: ['', '350+', '1,500+', '~32,000'] },
  ar: { title: 'المخطط العام التوضيحي', note: 'رسم توضيحي وليس خريطة مساحية. مواقع الكمبوندات على الخريطة الحية أدناه.', reg: 'السجل', rows: ['كمبوندات على الخريطة', 'شركات تسويق عقاري', 'سماسرة مستقلون', 'وحدات التجمع الخامس'], vals: ['', '+٣٥٠', '+١٬٥٠٠', '~٣٢٬٠٠٠'] },
} as const;

export default function SchematicPlan() {
  const { theme: siteTheme, isAr } = useSite();
  const [look, setLook] = useState<Look>({ theme: siteTheme === 'dark' ? 'dark' : 'light', lang: isAr ? 'ar' : 'en' });
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; zx: number; zy: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState(false);
  useEffect(() => {
    if (/[?&](theme|lang)=/.test(window.location.search)) {
      const p = new URLSearchParams(window.location.search);
      setQ(true);
      setLook((o) => ({ theme: p.get('theme') === 'dark' ? 'dark' : p.get('theme') === 'light' ? 'light' : o.theme, lang: p.get('lang') === 'ar' ? 'ar' : p.get('lang') === 'en' ? 'en' : o.lang }));
    }
  }, []);
  useEffect(() => { if (!q && !/[?&](theme|lang)=/.test(window.location.search)) setLook({ theme: siteTheme === 'dark' ? 'dark' : 'light', lang: isAr ? 'ar' : 'en' }); }, [siteTheme, isAr, q]);
  const ar = look.lang === 'ar';
  const dk = look.theme === 'dark';
  const t = T[look.lang];
  const b = BOX[look.theme];
  const clamp = (s: number, x: number, y: number, w: number, h: number) => ({ s, x: Math.min(0, Math.max(w - w * s, x)), y: Math.min(0, Math.max(h - h * s, y)) });
  const zoomBy = (f: number, cx?: number, cy?: number) => {
    const r = box.current!.getBoundingClientRect();
    const fx = cx ?? r.width / 2, fy = cy ?? r.height / 2;
    setZ((o) => {
      const s = Math.min(6, Math.max(1, o.s * f));
      const k = s / o.s;
      return clamp(s, fx - (fx - o.x) * k, fy - (fy - o.y) * k, r.width, r.height);
    });
  };
  const btn = (on: boolean): React.CSSProperties => ({ padding: '8px 16px', borderRadius: 999, fontSize: 11, letterSpacing: '.14em', textTransform: 'uppercase', cursor: 'pointer', border: `1px solid ${on ? '#c68b58' : '#dce1ea'}`, background: on ? '#c68b58' : '#fff', color: on ? '#fff' : '#1b2f4b' });
  const ink = dk ? '#eaf1f8' : '#1b2f4b', sub = dk ? '#9fb2c6' : '#5c6b7f';
  const rows = t.rows.map((r, i) => [r, i === 0 ? (ar ? HZDATA.compounds.length.toLocaleString('ar-EG') : String(HZDATA.compounds.length)) : t.vals[i]]);
  return (
    <section className="mx-auto" style={{ maxWidth: 1180, padding: '8px 24px 28px' }} dir={ar ? 'rtl' : 'ltr'} aria-label={t.title}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <h2 style={{ fontFamily: 'var(--display)', fontSize: 22, margin: 0, marginInlineEnd: 12, color: 'var(--ink, #1b2f4b)' }}>{t.title}</h2>
        <button style={btn(!dk)} onClick={() => { setQ(true); setLook((l) => ({ ...l, theme: 'light' })); }}>{ar ? 'فاتح' : 'Light'}</button>
        <button style={btn(dk)} onClick={() => { setQ(true); setLook((l) => ({ ...l, theme: 'dark' })); }}>{ar ? 'داكن' : 'Dark'}</button>
        <button style={btn(!ar)} onClick={() => { setQ(true); setLook((l) => ({ ...l, lang: 'en' })); }}>English</button>
        <button style={btn(ar)} onClick={() => { setQ(true); setLook((l) => ({ ...l, lang: 'ar' })); }}>العربية</button>
        <span style={{ marginInlineStart: 'auto', display: 'flex', gap: 6 }}>
          <button style={btn(false)} onClick={() => zoomBy(1.4)} aria-label="Zoom in">+</button>
          <button style={btn(false)} onClick={() => zoomBy(1 / 1.4)} aria-label="Zoom out">−</button>
          <button style={btn(false)} onClick={() => setZ({ s: 1, x: 0, y: 0 })}>{ar ? 'إعادة' : 'Reset'}</button>
        </span>
      </div>
      <div
        ref={box}
        style={{ position: 'relative', overflow: 'hidden', borderRadius: 24, aspectRatio: '1376 / 768', border: `1px solid ${dk ? '#1a2c44' : '#dce1ea'}`, boxShadow: '0 24px 60px -34px rgba(8,21,38,.35)', touchAction: 'none', cursor: z.s > 1 ? 'grab' : 'default', background: dk ? '#050c18' : '#f4f1ea' }}
        onWheel={(e) => { e.preventDefault(); const r = box.current!.getBoundingClientRect(); zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); }}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, zx: z.x, zy: z.y }; (e.target as Element).setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => { if (!drag.current) return; const r = box.current!.getBoundingClientRect(); setZ((o) => clamp(o.s, drag.current!.zx + e.clientX - drag.current!.x, drag.current!.zy + e.clientY - drag.current!.y, r.width, r.height)); }}
        onPointerUp={() => { drag.current = null; }}
      >
        <div style={{ position: 'absolute', inset: 0, transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})`, transformOrigin: '0 0' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/assets/masterplan/schematic-${look.theme}.webp`} alt={t.title} draggable={false} style={{ width: '100%', height: '100%', display: 'block', userSelect: 'none' }} />
          <div
            style={{ position: 'absolute', left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, minHeight: `${b.h}%`, boxSizing: 'border-box', padding: '1.1% 1.4%', borderRadius: 14, background: dk ? 'rgba(8,18,36,.97)' : 'rgba(255,255,255,.98)', border: `1px solid ${dk ? 'rgba(43,187,216,.45)' : '#e2dccf'}`, boxShadow: '0 8px 24px -12px rgba(8,21,38,.45)', color: ink, direction: ar ? 'rtl' : 'ltr', fontSize: 'clamp(8px,1.05vw,14px)' }}
          >
            <p style={{ margin: 0, fontWeight: 700, fontSize: '1.35em', fontFamily: 'var(--display)' }}>{t.reg}</p>
            {rows.map(([r, v]) => (
              <div key={r} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, borderTop: `1px solid ${dk ? '#1a2c44' : '#ece7dc'}`, marginTop: '.55em', paddingTop: '.5em' }}>
                <span style={{ color: sub }}>{r}</span>
                <b>{v}</b>
              </div>
            ))}
          </div>
        </div>
      </div>
      <p style={{ margin: '10px 4px 0', fontSize: 12, color: sub }}>{t.note}</p>
    </section>
  );
}
