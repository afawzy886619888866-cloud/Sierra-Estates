'use client';

/**
 * Sierra Estates — guided property request (smart filter).
 *
 * Replaces the long VIP inquiry form on /request with a filter-shaped flow:
 * compound → rent/sale → bedrooms → price band → name + phone, on one screen.
 *
 * The submission path is unchanged: it POSTs the same buyer-demand payload to
 * /api/viewing-requests that components/client/InquiryForm.tsx posts, so the
 * lead upsert, the CRM row and the stored request keep their current shape.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useSite } from '@/lib/site/SiteContext';
import { COMPOUND_CATALOG, type CompoundCatalogEntry } from '@/lib/site/compound-catalog';
import {
  ArrowRight,
  BedDouble,
  Check,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  RotateCcw,
  Search,
  Sparkles,
  Wallet,
} from 'lucide-react';

type Mode = 'sale' | 'rent';

type CompoundOption = CompoundCatalogEntry;

interface Band {
  key: string;
  max: number;
  en: string;
  ar: string;
}

// Starts from the generated catalog (real compounds, real inventory counts) and
// refreshes from /api/compounds/options on mount, so a compound added to the
// compounds table appears without a deploy.
const COMPOUNDS: CompoundOption[] = COMPOUND_CATALOG;

/** Everything a visitor might type for a compound: name, developer, zone, aliases. */
function compoundHaystack(c: CompoundOption): string {
  return [c.n, c.d, c.z, ...(c.a || [])].filter(Boolean).join(' ').toLowerCase();
}

const BEDS = ['1', '2', '3', '4', '5+'];

const SALE_BANDS: Band[] = [
  { key: 's-up6', max: 6_000_000, en: 'Up to 6M', ar: 'حتى ٦ مليون' },
  { key: 's-6-10', max: 10_000_000, en: '6–10M', ar: '٦–١٠ مليون' },
  { key: 's-10-15', max: 15_000_000, en: '10–15M', ar: '١٠–١٥ مليون' },
  { key: 's-15-25', max: 25_000_000, en: '15–25M', ar: '١٥–٢٥ مليون' },
  { key: 's-25p', max: 0, en: '25M+', ar: 'أكثر من ٢٥ مليون' },
];

const RENT_BANDS: Band[] = [
  { key: 'r-up40', max: 40_000, en: 'Up to 40k / month', ar: 'حتى ٤٠ ألف / شهر' },
  { key: 'r-40-70', max: 70_000, en: '40–70k / month', ar: '٤٠–٧٠ ألف / شهر' },
  { key: 'r-70-100', max: 100_000, en: '70–100k / month', ar: '٧٠–١٠٠ ألف / شهر' },
  { key: 'r-100p', max: 0, en: '100k+ / month', ar: 'أكثر من ١٠٠ ألف / شهر' },
];

const CAMPAIGN_KEY = 'SIERRA_CLIENT_25_OFF';
const DISCOUNT_PERCENT = 25;

function generatePassCode(): string {
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `SE-VIP25-${rand}`;
}

const DEFAULT_SALE_BAND = 's-6-10';
const DEFAULT_RENT_BAND = 'r-40-70';
const DEFAULT_BEDS = '3';

function normalizeLocalMobile(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.startsWith('0020')) return `0${digits.slice(4)}`;
  if (digits.startsWith('20') && digits.length === 12) return `0${digits.slice(2)}`;
  return digits;
}

interface Submitted {
  code: string;
  passCode: string;
  compound: string;
  mode: Mode;
  beds: string;
  band: string;
  /** Set when the compound the visitor picked had nothing and the zone answered. */
  compoundFallback?: { requested: string[]; zone: string } | null;
}

export default function RequestFilterFlow() {
  const { lang } = useSite();
  const isAr = lang === 'ar';

  // Unit context (migration 20261211_063 → inquiries.listing_id): when the
  // flow was opened from a listing page (?listing=<code>), the reference rides
  // along with the submit so "which units are most requested" is answerable.
  const [listingId, setListingId] = useState('');
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('listing');
    if (fromUrl) setListingId(fromUrl.trim().slice(0, 120));
  }, []);

  const [query, setQuery] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [options, setOptions] = useState<CompoundOption[]>(COMPOUNDS);
  const [mode, setMode] = useState<Mode>('sale');
  const [beds, setBeds] = useState<string>(DEFAULT_BEDS);
  const [saleBand, setSaleBand] = useState<string>(DEFAULT_SALE_BAND);
  const [rentBand, setRentBand] = useState<string>(DEFAULT_RENT_BAND);
  const [name, setName] = useState('');
  const [wish, setWish] = useState('');
  // Optional WhatsApp consent. Unticked by default and never required.
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Submitted | null>(null);

  const bands = mode === 'rent' ? RENT_BANDS : SALE_BANDS;
  const bandKey = mode === 'rent' ? rentBand : saleBand;
  const band = bands.find((b) => b.key === bandKey) || bands[0];

  useEffect(() => {
    let alive = true;
    fetch('/api/compounds/options')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const list = (d as { options?: CompoundOption[] } | null)?.options;
        if (alive && Array.isArray(list) && list.length > 0) setOptions(list);
      })
      .catch(() => {
        /* keep the bundled catalog */
      });
    return () => {
      alive = false;
    };
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? options.filter((c) => compoundHaystack(c).includes(q)) : [...options];
    list.sort((a, b) => {
      const aRank = q && a.n.toLowerCase().startsWith(q) ? 0 : 1;
      const bRank = q && b.n.toLowerCase().startsWith(q) ? 0 : 1;
      return (
        aRank - bRank ||
        (a.z || '~').localeCompare(b.z || '~') ||
        b.c - a.c ||
        a.n.localeCompare(b.n)
      );
    });
    return list;
  }, [query, options]);

  const stockCount = useMemo(() => matches.filter((c) => c.c > 0).length, [matches]);

  function toggleCompound(name: string) {
    setPicked((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  }

  const compoundLabel =
    picked.length > 0
      ? picked.join(' · ')
      : isAr
        ? 'أي مكان في التجمع الخامس'
        : 'Anywhere in Fifth Settlement';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setError(isAr ? 'اكتب اسمك من فضلك.' : 'Please enter your name.');
      return;
    }
    const digits = normalizeLocalMobile(phone);
    if (!/^01[0125]\d{8}$/.test(digits)) {
      setError(
        isAr
          ? 'رقم موبايل مصري غير صحيح (مثال: 01012345678).'
          : 'Please enter a valid Egyptian mobile number (e.g. 01012345678).'
      );
      return;
    }

    setSubmitting(true);
    try {
      const passCode = generatePassCode();
      const notes = [
        '[Flow: smart filter]',
        `[Campaign: ${CAMPAIGN_KEY}]`,
        `[Discount: ${DISCOUNT_PERCENT}%]`,
        `[VIP Pass: ${passCode}]`,
        picked.length ? `[Preferred Compounds: ${picked.join(', ')}]` : '[Preferred: Greater New Cairo]',
        ...(listingId ? [`[Unit Reference: ${listingId}]`] : []),
        `[Mode: ${mode}]`,
        `[Bedrooms: ${beds}]`,
        `[Budget: ${band.en}]`,
        ...(wish.trim() ? [`[Wish: ${wish.trim()}]`] : []),
      ].join(' | ');

      const res = await fetch('/api/viewing-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          name: trimmedName,
          phone: digits,
          zone: picked[0] || undefined,
          compounds: picked,
          bedrooms: Number.parseInt(beds, 10) || 3,
          budget: band.en,
          budgetMax: band.max || undefined,
          dealType: mode === 'rent' ? 'rent' : 'resale',
          notes,
          // Free text the picker does not offer: it is recorded with the request
          // and, when no compound was picked, used as the compound hint so a
          // requirement typed by the client still reaches the matching.
          customCompound: picked.length === 0 && wish.trim() ? wish.trim().slice(0, 160) : undefined,
          // The unit this request was started from, when the flow was opened
          // via /request?listing=<code> from a listing page.
          ...(listingId ? { listingId } : {}),
          campaign: CAMPAIGN_KEY,
          discountPercent: DISCOUNT_PERCENT,
          voucherCode: passCode,
          limit: 5,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        requestCode?: string;
        id?: string;
        error?: string;
        /** The server's own words when it could not store the request. */
        message?: string;
        matchFunnel?: { compoundFallback?: { requested: string[]; zone: string } | null };
      };
      if (!res.ok) {
        // A request that was not stored must never read as received: the server
        // sends a sentence telling the visitor to call, and that is what shows.
        throw new Error(data.message || data.error || (isAr ? 'تعذر إرسال الطلب.' : 'Could not send the request.'));
      }

      setDone({
        code: data.requestCode || data.id || `REQ-${Date.now().toString(36).toUpperCase()}`,
        passCode,
        compound: compoundLabel,
        mode,
        beds,
        band: band.en,
        compoundFallback: data.matchFunnel?.compoundFallback ?? null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر إرسال الطلب.' : 'Could not send the request.');
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    setDone(null);
    setError(null);
    setPicked([]);
    setQuery('');
    setMode('sale');
    setBeds(DEFAULT_BEDS);
    setSaleBand(DEFAULT_SALE_BAND);
    setRentBand(DEFAULT_RENT_BAND);
    setName('');
    setPhone('');
  }

  if (done) {
    return (
      <div className="srf-card srf-done">
        <span className="srf-done-ic">
          <Check style={{ width: 22, height: 22 }} />
        </span>
        <h2>{isAr ? 'وصلنا طلبك' : 'Request received'}</h2>
        <p className="srf-done-sub">
          {isAr
            ? 'مستشار سييرا هيبعتلك ترشيحات مطابقة على نفس الرقم.'
            : 'A Sierra advisor will send matching units to the same number.'}
        </p>
        {done.compoundFallback && (
          <p className="srf-done-sub srf-done-note" role="status">
            {isAr
              ? `مفيش متاح في ${done.compoundFallback.requested.join(' أو ')} دلوقتي، ودي أقرب اختيارات في ${done.compoundFallback.zone}. مستشارنا هيكلمك يظبطها معاك.`
              : `Nothing available in ${done.compoundFallback.requested.join(' or ')} right now, so these are the closest options in ${done.compoundFallback.zone}. An advisor will call you to narrow it down.`}
          </p>
        )}
        <div className="srf-code">
          <span>{isAr ? 'رقم الطلب' : 'Request'}</span>
          <strong>{done.code}</strong>
        </div>
        <div className="srf-code" style={{ marginTop: 8 }}>
          <span>{isAr ? 'كود الخصم' : 'Discount pass'}</span>
          <strong>{done.passCode}</strong>
        </div>
        <ul className="srf-summary">
          <li><MapPin style={{ width: 14, height: 14 }} /> {done.compound}</li>
          <li><BedDouble style={{ width: 14, height: 14 }} /> {done.beds} {isAr ? 'غرف' : 'bed'}</li>
          <li><Wallet style={{ width: 14, height: 14 }} /> {done.band}</li>
          <li>{done.mode === 'rent' ? (isAr ? 'إيجار' : 'Rent') : (isAr ? 'بيع' : 'Sale')}</li>
        </ul>
        <div className="srf-done-actions">
          <a
            className="srf-wa"
            href={`https://wa.me/201133892192?text=${encodeURIComponent(
              isAr ? `مرحبا، بعت طلب رقم ${done.code}` : `Hello, I just sent request ${done.code}`
            )}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle style={{ width: 15, height: 15 }} />
            {isAr ? 'تابع على واتساب' : 'Continue on WhatsApp'}
          </a>
          <button type="button" className="srf-again" onClick={reset}>
            <RotateCcw style={{ width: 14, height: 14 }} />
            {isAr ? 'طلب تاني' : 'New request'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="srf-card" onSubmit={submit}>
      <style>{`
        .srf-card{background:rgba(13,33,54,.82);border:1px solid rgba(201,168,76,.28);border-radius:18px;padding:22px;backdrop-filter:blur(14px);color:#e8eef6}
        .srf-row+.srf-row{margin-top:14px}
        .srf-lbl{display:flex;align-items:center;gap:7px;font-size:11.5px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:rgba(233,193,118,.92);margin-bottom:9px}
        .srf-lbl span.n{color:rgba(232,238,246,.45);font-weight:700}
        .srf-search{display:flex;align-items:center;gap:9px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:0 12px;height:46px}
        .srf-search input{flex:1;background:transparent;border:0;outline:0;color:#fff;font-size:14px;height:100%}
        .srf-search input::placeholder{color:rgba(232,238,246,.5)}
        .srf-browse{background:transparent;border:0;color:#e9c176;font-size:12px;font-weight:800;cursor:pointer;padding:6px 2px;white-space:nowrap}
        .srf-picked{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12.5px;color:#e9c176;font-weight:700}
        .srf-list{margin-top:8px;max-height:min(58vh,460px);overflow:auto;border:1px solid rgba(255,255,255,.1);border-radius:12px;background:rgba(6,17,34,.55)}
        .srf-zone{position:sticky;top:0;z-index:1;padding:7px 12px;background:rgba(9,24,40,.96);color:#e9c176;font-size:10.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;border-bottom:1px solid rgba(255,255,255,.08)}
        .srf-summary{padding:9px 12px;font-size:11.5px;color:rgba(232,238,246,.62);border-bottom:1px solid rgba(255,255,255,.08)}
        .srf-opt.empty{opacity:.62}
        .srf-opt{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:10px 12px;background:transparent;border:0;border-bottom:1px solid rgba(255,255,255,.06);color:#e8eef6;font-size:13.5px;text-align:start;cursor:pointer}
        .srf-opt:last-child{border-bottom:0}
        .srf-opt:hover,.srf-opt.on{background:rgba(201,168,76,.14);color:#fff}
        .srf-opt small{color:rgba(232,238,246,.5);font-size:11px;text-align:end}
        .srf-count{margin-inline-start:auto;font-size:10.5px;letter-spacing:.04em;text-transform:none;color:#e9c176}
        .srf-opt-name{display:inline-flex;align-items:center;gap:8px;min-width:0}
        .srf-box{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:4px;border:1px solid rgba(255,255,255,.28);flex:0 0 auto}
        .srf-box.on{background:#c9a84c;border-color:#c9a84c;color:#061122}
        .srf-picked-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}
        .srf-picked-chip{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;background:rgba(201,168,76,.16);border:1px solid rgba(233,193,118,.45);color:#f3e3b8;font-size:12px;font-weight:700;cursor:pointer}
        .srf-picked-chip span{opacity:.75;font-size:13px;line-height:1}
        .srf-picked-clear{background:transparent;border:0;color:rgba(232,238,246,.6);font-size:11.5px;font-weight:700;cursor:pointer;text-decoration:underline;padding:6px 2px}
        .srf-chips{display:flex;flex-wrap:wrap;gap:8px}
        .srf-chip{display:inline-flex;align-items:center;gap:6px;padding:9px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);color:#dfe8f3;font-size:13px;font-weight:700;cursor:pointer;transition:all .18s ease}
        .srf-chip:hover{border-color:rgba(233,193,118,.55);color:#fff}
        .srf-chip.on{background:linear-gradient(135deg,#c9a84c,#dfad3a);border-color:transparent;color:#061122;box-shadow:0 0 14px rgba(201,168,76,.4)}
        .srf-chip.wide{padding:11px 20px;font-size:13.5px}
        .srf-fields{display:grid;grid-template-columns:1fr 1fr;gap:10px}
        .srf-field{display:flex;align-items:center;gap:9px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:0 12px;height:48px}
        .srf-field input{flex:1;background:transparent;border:0;outline:0;color:#fff;font-size:14px;height:100%;min-width:0}
        .srf-field input::placeholder,.srf-field textarea::placeholder{color:rgba(232,238,246,.5)}
        .srf-field-wide{grid-column:1/-1}
        .srf-consent{display:flex;align-items:flex-start;gap:9px;margin-top:14px;font-size:12px;line-height:1.5;color:rgba(232,238,246,.72);cursor:pointer}
        .srf-consent input{width:16px;height:16px;flex:0 0 auto;margin-top:1px;accent-color:#c9a84c;cursor:pointer}
        .srf-field textarea{width:100%;background:transparent;border:0;outline:0;color:#fff;font-size:13.5px;line-height:1.5;resize:vertical;min-height:52px;font-family:inherit}
        .srf-submit{margin-top:18px;width:100%;display:inline-flex;align-items:center;justify-content:center;gap:9px;height:52px;border:0;border-radius:14px;background:linear-gradient(135deg,#c9a84c,#dfad3a);color:#061122;font-size:15px;font-weight:900;cursor:pointer;transition:transform .18s ease,box-shadow .18s ease}
        .srf-submit:hover{transform:translateY(-1px);box-shadow:0 10px 24px rgba(201,168,76,.28)}
        .srf-submit:disabled{opacity:.65;cursor:default;transform:none}
        .srf-note{margin:10px 0 0;font-size:11.5px;color:rgba(232,238,246,.55);text-align:center}
        .srf-err{margin:10px 0 0;font-size:12.5px;color:#fca5a5;text-align:center}
        .srf-done{text-align:center}
        .srf-done-ic{display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:50%;background:rgba(16,185,129,.16);color:#34d399;margin-bottom:12px}
        .srf-done h2{margin:0 0 6px;font-size:22px;color:#fff}
        .srf-done-sub{margin:0 auto 16px;max-width:420px;font-size:13px;color:rgba(232,238,246,.72)}
        .srf-code{display:inline-flex;flex-direction:column;gap:2px;padding:10px 18px;border-radius:12px;background:rgba(255,255,255,.06);border:1px solid rgba(233,193,118,.3)}
        .srf-code span{font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:rgba(232,238,246,.55)}
        .srf-code strong{font-size:16px;color:#e9c176;letter-spacing:.04em}
        .srf-summary{list-style:none;padding:0;margin:16px auto 0;display:flex;flex-wrap:wrap;gap:8px 16px;justify-content:center;font-size:12.5px;color:rgba(232,238,246,.8)}
        .srf-summary li{display:inline-flex;align-items:center;gap:6px}
        .srf-done-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:18px}
        .srf-wa{display:inline-flex;align-items:center;gap:7px;padding:11px 18px;border-radius:999px;background:#10b981;color:#04211a;font-weight:800;font-size:13px;text-decoration:none}
        .srf-again{display:inline-flex;align-items:center;gap:7px;padding:11px 18px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.16);color:#dfe8f3;font-weight:700;font-size:13px;cursor:pointer}
        @media (max-width:640px){
          .srf-card{padding:16px;border-radius:16px}
          .srf-fields{grid-template-columns:1fr}
          .srf-chip{padding:8px 12px;font-size:12.5px}
          .srf-card{margin-bottom:88px}
        }
      `}</style>

      <div className="srf-row">
        <div className="srf-lbl">
          <MapPin style={{ width: 13, height: 13 }} />
          {isAr ? 'الكمبوندات' : 'Compounds'} <span className="n">01</span>
          {picked.length > 0 && (
            <span className="srf-count">
              {isAr ? `${picked.length} مختار` : `${picked.length} selected`}
            </span>
          )}
        </div>
        <div className="srf-search">
          <Search style={{ width: 15, height: 15, color: 'rgba(233,193,118,.9)' }} />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setListOpen(true);
            }}
            onFocus={() => setListOpen(true)}
            placeholder={isAr ? 'دوّر باسم الكمبوند أو المطوّر…' : 'Search a compound or developer…'}
            aria-label={isAr ? 'ابحث عن كمبوند' : 'Search a compound'}
          />
          <button
            type="button"
            className="srf-browse"
            onClick={() => setListOpen((v) => !v)}
            aria-expanded={listOpen}
          >
            {listOpen ? (isAr ? 'إغلاق' : 'Close') : isAr ? 'تصفح' : 'Browse'}
          </button>
        </div>
        {picked.length > 0 ? (
          <div className="srf-picked-chips">
            {picked.map((name) => (
              <button
                key={name}
                type="button"
                className="srf-picked-chip"
                onClick={() => toggleCompound(name)}
                aria-label={isAr ? `إزالة ${name}` : `Remove ${name}`}
              >
                {name}
                <span aria-hidden>&times;</span>
              </button>
            ))}
            <button type="button" className="srf-picked-clear" onClick={() => setPicked([])}>
              {isAr ? 'مسح الكل' : 'Clear all'}
            </button>
          </div>
        ) : (
          <div className="srf-picked">{compoundLabel}</div>
        )}
        {listOpen && (
        <div
          className="srf-list"
          role="listbox"
          aria-multiselectable="true"
          aria-label={isAr ? 'الكمبوندات' : 'Compounds'}
        >
          <button
            type="button"
            className={`srf-opt${picked.length === 0 ? ' on' : ''}`}
            onClick={() => {
              setPicked([]);
              setQuery('');
            }}
          >
            <span>{isAr ? 'أي مكان في التجمع الخامس' : 'Anywhere in Fifth Settlement'}</span>
            <small>{isAr ? 'الأوسع' : 'widest'}</small>
          </button>
          <div className="srf-summary">
            {isAr
              ? `${matches.length} كمبوند · ${stockCount} فيهم وحدات متاحة`
              : `${matches.length} compounds · ${stockCount} with units available`}
          </div>
          {matches.map((c, index) => {
            const on = picked.includes(c.n);
            const showZone = Boolean(c.z) && c.z !== matches[index - 1]?.z;
            const meta = [
              c.c > 0 ? (isAr ? `${c.c.toLocaleString('ar-EG')} وحدة` : `${c.c.toLocaleString('en-US')} units`) : '',
              c.d || '',
              c.z || '',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <React.Fragment key={c.n}>
                {showZone ? <div className="srf-zone">{c.z}</div> : null}
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`srf-opt${on ? ' on' : ''}${c.c === 0 ? ' empty' : ''}`}
                  onClick={() => toggleCompound(c.n)}
                >
                  <span className="srf-opt-name">
                    <span className={`srf-box${on ? ' on' : ''}`} aria-hidden>
                      {on ? <Check style={{ width: 11, height: 11 }} /> : null}
                    </span>
                    {c.n}
                  </span>
                  <small>{meta}</small>
                </button>
              </React.Fragment>
            );
          })}
          {matches.length === 0 && (
            <div className="srf-opt" style={{ cursor: 'default', opacity: 0.7 }}>
              {isAr
                ? 'مفيش كمبوند بالاسم ده — سيبها "أي مكان" أو كلّمنا على واتساب'
                : 'No compound matches that — leave it on Anywhere, or tell us on WhatsApp'}
            </div>
          )}
        </div>
        )}
      </div>

      <div className="srf-row">
        <div className="srf-lbl">
          <Wallet style={{ width: 13, height: 13 }} />
          {isAr ? 'بيع ولا إيجار' : 'Buy or rent'} <span className="n">02</span>
        </div>
        <div className="srf-chips">
          <button
            type="button"
            className={`srf-chip wide${mode === 'sale' ? ' on' : ''}`}
            aria-pressed={mode === 'sale'}
            onClick={() => setMode('sale')}
          >
            {isAr ? 'شراء' : 'Buy'}
          </button>
          <button
            type="button"
            className={`srf-chip wide${mode === 'rent' ? ' on' : ''}`}
            aria-pressed={mode === 'rent'}
            onClick={() => setMode('rent')}
          >
            {isAr ? 'إيجار' : 'Rent'}
          </button>
        </div>
      </div>

      <div className="srf-row">
        <div className="srf-lbl">
          <BedDouble style={{ width: 13, height: 13 }} />
          {isAr ? 'عدد الغرف' : 'Bedrooms'} <span className="n">03</span>
        </div>
        <div className="srf-chips">
          {BEDS.map((b) => (
            <button
              key={b}
              type="button"
              className={`srf-chip${beds === b ? ' on' : ''}`}
              aria-pressed={beds === b}
              onClick={() => setBeds(b)}
            >
              {b}
            </button>
          ))}
        </div>
      </div>

      <div className="srf-row">
        <div className="srf-lbl">
          <Wallet style={{ width: 13, height: 13 }} />
          {isAr ? 'الميزانية' : 'Price range'} <span className="n">04</span>
        </div>
        <div className="srf-chips">
          {bands.map((b) => (
            <button
              key={b.key}
              type="button"
              className={`srf-chip${band.key === b.key ? ' on' : ''}`}
              aria-pressed={band.key === b.key}
              onClick={() => (mode === 'rent' ? setRentBand(b.key) : setSaleBand(b.key))}
            >
              {isAr ? b.ar : b.en}
            </button>
          ))}
        </div>
      </div>

      <div className="srf-row">
        <div className="srf-lbl">
          <Phone style={{ width: 13, height: 13 }} />
          {isAr ? 'نكلمك إزاي' : 'Where to reach you'} <span className="n">05</span>
        </div>
        <div className="srf-fields">
          <div className="srf-field">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isAr ? 'اسمك' : 'Your name'}
              aria-label={isAr ? 'الاسم' : 'Your name'}
              autoComplete="name"
            />
          </div>
          <div className="srf-field">
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={isAr ? '01xxxxxxxxx' : '01xxxxxxxxx'}
              aria-label={isAr ? 'رقم الموبايل' : 'Mobile number'}
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
            />
          </div>
        </div>
      </div>

      <div className="srf-row">
        <div className="srf-lbl">
          <Sparkles style={{ width: 13, height: 13 }} />
          {isAr ? 'أي حاجة تانية' : 'Anything else'} <span className="n">06</span>
          <span className="srf-count">{isAr ? 'اختياري' : 'optional'}</span>
        </div>
        <div className="srf-field srf-field-wide">
          <textarea
            value={wish}
            onChange={(e) => setWish(e.target.value)}
            rows={2}
            maxLength={200}
            placeholder={
              isAr
                ? 'مثال: دور أرضي بحديقة، أو كمبوند مش في القايمة'
                : 'e.g. ground floor with a garden, or a compound that is not in the list'
            }
            aria-label={isAr ? 'أي حاجة تانية' : 'Anything else'}
          />
        </div>
      </div>

      <label className="srf-consent">
        <input
          type="checkbox"
          checked={whatsappOptIn}
          onChange={(e) => setWhatsappOptIn(e.target.checked)}
          aria-label={isAr ? 'أوافق على التواصل على واتساب' : 'Agree to be contacted on WhatsApp'}
        />
        <span>
          {isAr
            ? 'موافق تتواصلوا معايا على واتساب بوحدات مناسبة وبخصوص الإيجار. اختياري.'
            : 'I agree to be contacted on WhatsApp about matching units and about renting. Optional.'}
        </span>
      </label>

      <button type="submit" className="srf-submit" disabled={submitting}>
        {submitting ? <Loader2 style={{ width: 17, height: 17 }} /> : <ArrowRight style={{ width: 17, height: 17 }} />}
        {submitting
          ? isAr ? 'بنبعت…' : 'Sending…'
          : isAr ? 'وريني الوحدات المناسبة' : 'Show my matching units'}
      </button>
      {error && <p className="srf-err">{error}</p>}
      <p className="srf-note">
        {isAr
          ? 'من غير حساب. بنستخدم رقمك للتواصل على الطلب بس.'
          : 'No account needed. Your number is used to answer this request only.'}
      </p>
    </form>
  );
}
