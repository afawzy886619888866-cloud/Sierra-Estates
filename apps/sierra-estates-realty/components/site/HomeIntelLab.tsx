'use client';
import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { calculateRoi } from '@/lib/site/roi-calculator';
import { useSite } from '@/lib/site/SiteContext';
export interface IntelComp { cmp: string; type: string; area: number; price: number; mode: string }

/**
 * Homepage "Price & Yield Lab": fair-price range (AVM style) and ROI/yield analysis.
 * Every number comes from recorded listings in the loaded inventory or from inputs the visitor
 * can see and edit. Nothing is invented: with too few comparables the tool says so.
 */
const MIN_COMPS = 3;

function quantile(sorted: number[], q: number) {
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export default function HomeIntelLab({ comps: usable0, status }: { comps: IntelComp[]; status: 'loading' | 'ready' | 'error' }) {
  const { isAr } = useSite();
  const [mode, setMode] = useState<'price' | 'roi'>('price');
  const [compound, setCompound] = useState('');
  const [type, setType] = useState('');
  const [area, setArea] = useState('180');
  const [asking, setAsking] = useState('');
  const [costsPct, setCostsPct] = useState('10');
  const [growth, setGrowth] = useState('5');
  const [years, setYears] = useState('5');

  const usable = usable0;
  const compounds = useMemo(() => {
    const m = new Map<string, number>();
    usable.filter((l) => l.mode !== 'rent').forEach((l) => m.set(l.cmp, (m.get(l.cmp) || 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [usable]);
  const cmp = compound || compounds[0]?.[0] || '';
  const types = useMemo(
    () => [...new Set(usable.filter((l) => l.cmp === cmp && l.mode !== 'rent' && l.type).map((l) => l.type))],
    [usable, cmp]
  );
  const areaN = Number(area);
  const fmtM = (n: number) => `${(n / 1_000_000).toFixed(2)}M`;
  const money = (n: number) => new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-EG', { maximumFractionDigits: 0 }).format(n);

  const pool0 = useMemo(() => {
    const sale = usable.filter((l) => l.cmp === cmp && l.mode !== 'rent');
    const sameType = type ? sale.filter((l) => l.type === type) : sale;
    const pool = sameType.length >= MIN_COMPS ? sameType : sale;
    const ppm = pool.map((l) => Number(l.price) / Number(l.area)).sort((a, b) => a - b);
    const rent = usable.filter((l) => l.cmp === cmp && l.mode === 'rent');
    const rentPool = (type ? rent.filter((l) => l.type === type) : rent);
    const rp = (rentPool.length >= MIN_COMPS ? rentPool : rent).map((l) => Number(l.price) / Number(l.area)).sort((a, b) => a - b);
    return { ppm, rp };
  }, [usable, cmp, type]);
  const comps = pool0;

  const fair = useMemo(() => {
    if (comps.ppm.length < MIN_COMPS || !(areaN > 0)) return null;
    const lo = quantile(comps.ppm, 0.25) * areaN;
    const mid = quantile(comps.ppm, 0.5) * areaN;
    const hi = quantile(comps.ppm, 0.75) * areaN;
    return { lo, mid, hi, n: comps.ppm.length, perM: mid / areaN };
  }, [comps, areaN]);

  const rent = useMemo(() => (comps.rp.length >= MIN_COMPS && areaN > 0 ? quantile(comps.rp, 0.5) * areaN : null), [comps, areaN]);
  const askingN = Number(asking);
  const verdict = fair && askingN > 0
    ? askingN < fair.lo ? 'below' : askingN > fair.hi ? 'above' : 'within'
    : null;
  const diff = fair && askingN > 0 ? ((askingN - fair.mid) / fair.mid) * 100 : null;

  const roi = useMemo(() => {
    const base = askingN > 0 ? askingN : fair?.mid;
    if (!base || rent === null) return null;
    try {
      const annualCosts = rent * 12 * (Number(costsPct) / 100);
      return calculateRoi({ price: base, monthlyRent: rent, annualCosts, annualGrowthPct: Number(growth), years: Math.round(Number(years)) });
    } catch { return null; }
  }, [askingN, fair, rent, costsPct, growth, years]);

  const T = isAr ? {
    eye: 'محرك الذكاء العقاري', title: 'اعرف السعر العادل والعائد قبل ما تتفاوض',
    sub: 'نطاق سعر عادل وتحليل عائد من السجلات المنشورة فعلاً، لا من أرقام مفترضة.',
    tPrice: 'نطاق السعر العادل', tRoi: 'تحليل العائد',
    cmp: 'الكمبوند', type: 'النوع', any: 'كل الأنواع', area: 'المساحة (م²)', ask: 'السعر المطلوب (اختياري)',
    range: 'النطاق العادل', mid: 'الوسيط', perM: 'سعر المتر', based: 'مبني على', listings: 'سجل منشور',
    low: 'أقل من النطاق', within: 'داخل النطاق', high: 'أعلى من النطاق', vs: 'عن الوسيط',
    few: 'السجلات المنشورة في هذا الكمبوند قليلة جداً لتقدير سعر عادل بثقة. جرّب كمبوناً آخر.',
    loading: 'جاري تحميل السجلات…', err: 'تعذر تحميل السجلات الآن.',
    costs: 'مصاريف سنوية (% من الإيجار)', growth: 'نمو سنوي مفترض (%)', years: 'المدة (سنوات)',
    gy: 'العائد الإجمالي', ny: 'العائد الصافي', pay: 'الاسترداد من الإيجار', tr: 'العائد الكلي', yrs: 'سنة', rentEst: 'إيجار شهري وسيط', on: 'على سعر',
    norent: 'لا توجد سجلات إيجار كافية في هذا الكمبوند لحساب العائد.',
    note: 'افتراضات النمو والمصاريف خاصة بك وليست توقعاً للسوق. تقدير إرشادي والتقييم النهائي بعد المعاينة.',
    more1: 'أداة التسعير الكاملة', more2: 'حاسبة العائد الكاملة', egp: 'جنيه',
  } : {
    eye: 'Intelligence engine', title: 'Know the fair price and the yield before you negotiate',
    sub: 'A fair-price range and a yield analysis built from recorded listings, not assumed numbers.',
    tPrice: 'Fair price range', tRoi: 'ROI & yield',
    cmp: 'Compound', type: 'Type', any: 'Any type', area: 'Area (m²)', ask: 'Asking price (optional)',
    range: 'Fair range', mid: 'Median', perM: 'Per m²', based: 'Based on', listings: 'recorded listings',
    low: 'Below the range', within: 'Within the range', high: 'Above the range', vs: 'vs median',
    few: 'Too few recorded listings in this compound for a confident fair price. Try another compound.',
    loading: 'Loading recorded listings…', err: 'Could not load listings right now.',
    costs: 'Annual costs (% of rent)', growth: 'Assumed annual growth (%)', years: 'Horizon (years)',
    gy: 'Gross yield', ny: 'Net yield', pay: 'Rent-only payback', tr: 'Total return', yrs: 'years', rentEst: 'Median monthly rent', on: 'on price',
    norent: 'Not enough recorded rental listings in this compound to compute a yield.',
    note: 'Growth and cost inputs are yours, not a market forecast. Indicative estimate; final valuation follows an inspection.',
    more1: 'Full pricing tool', more2: 'Full ROI calculator', egp: 'EGP',
  };

  return (
    <section className="block intel-lab" id="intel-lab" aria-labelledby="intel-lab-title" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="wrap">
        <div className="intel-head">
          <div className="intel-eye"><span className="intel-dot" />{T.eye}</div>
          <h2 id="intel-lab-title">{T.title}</h2>
          <p>{T.sub}</p>
        </div>
        <div className="intel-card">
          <div className="intel-tabs" role="tablist">
            <button role="tab" aria-selected={mode === 'price'} className={mode === 'price' ? 'on' : ''} onClick={() => setMode('price')}>{T.tPrice}</button>
            <button role="tab" aria-selected={mode === 'roi'} className={mode === 'roi' ? 'on' : ''} onClick={() => setMode('roi')}>{T.tRoi}</button>
          </div>
          <div className="intel-grid">
            <div className="intel-in">
              <label>{T.cmp}
                <select value={cmp} onChange={(e) => { setCompound(e.target.value); setType(''); }}>
                  {compounds.map(([c, n]) => <option key={c} value={c}>{c} ({n})</option>)}
                </select>
              </label>
              <label>{T.type}
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="">{T.any}</option>
                  {types.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </label>
              <label>{T.area}
                <input type="number" inputMode="decimal" min={20} max={2000} value={area} onChange={(e) => setArea(e.target.value)} />
              </label>
              <label>{T.ask}
                <input type="number" inputMode="decimal" min={0} placeholder="12,000,000" value={asking} onChange={(e) => setAsking(e.target.value)} />
              </label>
              {mode === 'roi' && (
                <div className="intel-row3">
                  <label>{T.costs}<input type="number" min={0} max={100} value={costsPct} onChange={(e) => setCostsPct(e.target.value)} /></label>
                  <label>{T.growth}<input type="number" min={-100} max={100} value={growth} onChange={(e) => setGrowth(e.target.value)} /></label>
                  <label>{T.years}<input type="number" min={1} max={50} value={years} onChange={(e) => setYears(e.target.value)} /></label>
                </div>
              )}
            </div>
            <div className="intel-out" aria-live="polite">
              {status === 'loading' && <p className="intel-msg">{T.loading}</p>}
              {status === 'error' && <p className="intel-msg">{T.err}</p>}
              {status === 'ready' && !fair && <p className="intel-msg">{T.few}</p>}
              {fair && mode === 'price' && (
                <>
                  <div className="intel-k">{T.range} · {T.egp}</div>
                  <div className="intel-big">{fmtM(fair.lo)} – {fmtM(fair.hi)}</div>
                  <div className="intel-bar" aria-hidden="true">
                    <span className="intel-bar-fill" />
                    {askingN > 0 && (
                      <i style={{ insetInlineStart: `${Math.min(100, Math.max(0, 25 + ((askingN - fair.lo) / (fair.hi - fair.lo)) * 50))}%` }} />
                    )}
                  </div>
                  <dl className="intel-dl">
                    <div><dt>{T.mid}</dt><dd>{fmtM(fair.mid)}</dd></div>
                    <div><dt>{T.perM}</dt><dd>{money(fair.perM)}</dd></div>
                    <div><dt>{T.based}</dt><dd>{fair.n} {T.listings}</dd></div>
                  </dl>
                  {verdict && diff !== null && (
                    <div className={`intel-verdict ${verdict}`}>
                      {verdict === 'below' ? T.low : verdict === 'above' ? T.high : T.within} · {diff > 0 ? '+' : ''}{diff.toFixed(1)}% {T.vs}
                    </div>
                  )}
                </>
              )}
              {fair && mode === 'roi' && (
                roi && rent !== null ? (
                  <>
                    <div className="intel-k">{T.ny}</div>
                    <div className="intel-big">{roi.netYield.toFixed(2)}%</div>
                    <dl className="intel-dl">
                      <div><dt>{T.gy}</dt><dd>{roi.grossYield.toFixed(2)}%</dd></div>
                      <div><dt>{T.rentEst}</dt><dd>{money(rent)} {T.egp}</dd></div>
                      <div><dt>{T.pay}</dt><dd>{roi.paybackYears === null ? '-' : `${roi.paybackYears.toFixed(1)} ${T.yrs}`}</dd></div>
                      <div><dt>{T.tr}</dt><dd>{roi.totalReturn.toFixed(1)}%</dd></div>
                    </dl>
                    <div className="intel-sub">{T.on} {askingN > 0 ? money(askingN) : money(fair.mid)} {T.egp}</div>
                  </>
                ) : <p className="intel-msg">{T.norent}</p>
              )}
              <p className="intel-note">{T.note}</p>
            </div>
          </div>
          <div className="intel-links">
            <Link href="/pricing">{T.more1} →</Link>
            <Link href="/roi">{T.more2} →</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
