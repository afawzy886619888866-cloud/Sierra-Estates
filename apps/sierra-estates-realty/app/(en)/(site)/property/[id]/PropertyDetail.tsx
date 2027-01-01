'use client';

/** Port of deploy/property.html. */
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  MapPin, BedDouble, Bath, Scaling, Phone, Calendar, ArrowRight, FileText, Paintbrush, CheckCircle2, Send, Headset,
} from 'lucide-react';
import SiteShell from '@/components/site/SiteShell';
import PropertyCard, { type CardListing } from '@/components/site/PropertyCard';
import { listingDateLabels } from '@/lib/inventory/freshness';
import { Reveal } from '@/components/site/Reveal';
import { useSite } from '@/lib/site/SiteContext';
import { clientView, type PhotoRequestState } from '@/lib/inventory/photo-request-state';
import { HZDATA } from '@/lib/site/data';
import { CurrencyGoldSelector } from '@/components/site/CurrencyGoldSelector';
import { listingPhotoLinks } from '@/lib/inventory/photo-links';
import { isStockPhotoUrl } from '@/lib/site/luxury-images';
import PropertyIntelligenceDossier from '@/components/site/PropertyIntelligenceDossier';
import { SiteConfig } from '@/lib/config';
import { arabicPropertyType, arabicInventoryTerm } from '@/lib/site/inventory-terms-ar';
import { offerTypeOf, hasConfirmedOfferType, type OfferType } from '@/lib/inventory/offer-type';
import VirtualTourViewer from '@/components/virtual-tour/VirtualTourViewer';

// Throwaway: proves the merge endpoint refuses a customer-facing diff without a recorded decision.
export default function PropertyDetail({
  id,
  tourUrl,
  requestState,
}: {
  id: string;
  tourUrl?: string | null;
  /** The client's own photo request on this unit, when they arrived with its token. */
  requestState?: PhotoRequestState | null;
}) {
  const { t, isAr } = useSite();
  // The Arabic tree renders this same page at /ar/property/<id>, so every link
  // back into the catalogue has to stay in Arabic.
  const propertiesHref = isAr ? '/ar/properties' : '/properties';
  const unitBasePath = isAr ? '/ar/property' : '/property';
  // A client who asked for this unit's photos arrives here with their token, so
  // the page tells them where the request stands instead of looking like they
  // never asked. No token, no banner: another client's request is not ours to show.
  const requestView = requestState ? clientView(requestState, isAr) : null;
  const listings = HZDATA.listings as CardListing[];

  // Phase 4/B3: single-row lookup via /api/listings/[id] instead of
  // downloading the entire inventory to render one unit. The endpoint returns
  // the app-vocabulary record (compound/price/beds/area/mode/…) and a real
  // 404 for unknown ids — no fabricated fallback (Master Rule 5).
  const [liveUnit, setLiveUnit] = useState<CardListing | null>(null);
  const [liveExtra, setLiveExtra] = useState<{ description?: string; furnishing?: string }>({});
  /**
   * rent, sale, or UNKNOWN (2027-01-01). The row names the offer type in two
   * spellings and sometimes names neither; this page used to turn every "not
   * rent" into a sale, so a rental could be printed as a sale at its monthly
   * figure. Unknown renders the price with no transaction claimed and no
   * calculator - see lib/inventory/offer-type.ts.
   */
  const [offer, setOffer] = useState<OfferType>('unknown');
  const [loadingLive, setLoadingLive] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);
    setLoadingLive(true);
    setLiveUnit(null);
    setLiveExtra({});
    fetch(`/api/listings/${encodeURIComponent(String(id))}`)
      .then((r) => {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`listings API ${r.status}`);
        return r.json();
      })
      .then((u: any) => {
        if (cancelled || !u || !u.id) return;
        const mode = u.mode === 'rent' || u.dealType === 'rent' ? 'rent' : 'sale';
        // The offer type is decided once, by the shared rule, and the labels
        // below read this rather than re-deriving it.
        setOffer(offerTypeOf({ mode: u.mode, dealType: u.dealType, price: Number(u.price) || 0 }));
        const price = Number(u.price) || 0;
        setLiveExtra({
          description: typeof u.description === 'string' && u.description.trim() ? u.description.trim() : undefined,
          furnishing: typeof u.furnishing === 'string' && u.furnishing.trim() ? u.furnishing.trim() : undefined,
        });
        setLiveUnit({
          id: 0,
          code: u.code || u.referenceCode || u.refId || String(u.id),
          cmp: u.compound || u.locationArea || '',
          zone: u.zone || u.locationArea || '',
          type: u.type || u.propertyType || '',
          beds: u.beds ?? 0,
          bath: u.bath ?? 0,
          area: u.area ?? u.areaSqm ?? 0,
          price, // Preserve the exact source asking amount, especially monthly rent.
          egpM: price > 0 ? price / 1_000_000 : 0,
          usd: price > 0 ? (mode === 'rent' ? Math.round(price / 50) : Math.round(price / 48.5)) : 0,
          ai: Number(u.ai ?? 0),
          tag: u.tag || (mode === 'rent' ? 'Rent' : 'Sale'),
          mode,
          agent: 'Sierra Advisor Desk',
          ago: u.ago || 'Live sync',
          // The real dates the page prints. `listedAt` is published_at, the
          // day the ad went live; `reconfirmedAt` is the last time a person
          // confirmed the unit is still available, and is null when nobody
          // has. Never a fabricated "checked today".
          listedAt: typeof u.listedAt === 'string' ? u.listedAt : null,
          reconfirmedAt: typeof u.reconfirmedAt === 'string' ? u.reconfirmedAt : null,
          finishing: u.finishing || undefined,
          img: (u.img && !isStockPhotoUrl(u.img)) ? u.img : (Array.isArray(u.images) && u.images[0] && !isStockPhotoUrl(u.images[0])) ? u.images[0] : '',
          images: Array.isArray(u.images) ? u.images.filter((x: unknown) => typeof x === 'string' && String(x).startsWith('http') && !isStockPhotoUrl(String(x)) && !String(x).includes('placeholder')) : [],
          tags: Array.isArray(u.tags) ? u.tags : [],
        });
      })
      .catch(() => { if (!cancelled) setLoadFailed(true); })
      .finally(() => {
        if (!cancelled) setLoadingLive(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const p: CardListing | undefined = liveUnit || undefined;
  // The type arrives in English from the inventory row. On the Arabic page the
  // heading must not read "Property in Madinaty": it is the first line a
  // visitor reads, and one English word there undoes the rest of the page.
  // Declared here, after p: the type comes from the row.
  const typeWord = isAr ? arabicPropertyType(p?.type) : p?.type || 'Property';
  const inWord = isAr ? 'في' : 'in';

  const [photo, setPhoto] = useState<string | null>(null);
  const [failedPhotos, setFailedPhotos] = useState<string[]>([]);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // ── Phase 8: real viewing request flow (PROPERTY → REQUEST → SLOT →
  // CONFIRM). The old block here downloaded an .ics with a HARDCODED PAST
  // DATE (2026-09-01) — a fabricated slot. This form writes a real
  // public.viewings row via /api/viewing-requests and only then offers
  // calendar/WhatsApp confirmation for the REAL chosen date.
  const [showViewingForm, setShowViewingForm] = useState(false);
  const [viewingDate, setViewingDate] = useState('');
  const [viewingTime, setViewingTime] = useState('morning');
  const [visitorName, setVisitorName] = useState('');
  const [visitorPhone, setVisitorPhone] = useState('');
  const [viewingSubmitting, setViewingSubmitting] = useState(false);
  const [viewingResult, setViewingResult] = useState<
    { ok: true; whatsappConfirmUrl: string; calendarLink: string; date: string } | { ok: false; error: string } | null
  >(null);

  const submitViewingRequest = async () => {
    if (!viewingDate || !visitorName.trim() || !visitorPhone.trim()) {
      setViewingResult({ ok: false, error: isAr ? 'يرجى إدخال الاسم والهاتف والتاريخ.' : 'Please provide your name, phone, and a preferred date.' });
      return;
    }
    setViewingSubmitting(true);
    setViewingResult(null);
    try {
      const res = await fetch('/api/viewing-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          propertyCode: p?.code || String(id),
          visitorName: visitorName.trim(),
          visitorPhone: visitorPhone.trim(),
          preferredDate: viewingDate,
          preferredTime: viewingTime,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setViewingResult({ ok: true, whatsappConfirmUrl: data.whatsappConfirmUrl, calendarLink: data.calendarLink, date: viewingDate });
      } else {
        setViewingResult({ ok: false, error: data.error || `Request failed (HTTP ${res.status})` });
      }
    } catch (e: unknown) {
      setViewingResult({ ok: false, error: e instanceof Error ? e.message : 'Network error' });
    } finally {
      setViewingSubmitting(false);
    }
  };
  const [activeImgIndex, setActiveImgIndex] = useState(0);

  const openLightbox = (idx: number) => {
    setActiveImgIndex(idx);
    setLightboxOpen(true);
  };

  if (!p && loadingLive) {
    // Avoid a "not found" flash while the live lookup is in flight.
    return (
      <SiteShell active="best">
        <section className="block" style={{ minHeight: '60vh', display: 'grid', placeItems: 'center' }}>
          <div className="wrap" style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 14 }}>
            {isAr ? 'جاري تحميل الوحدة…' : 'Loading listing…'}
          </div>
        </section>
      </SiteShell>
    );
  }

  if (!p) {
    return (
      <SiteShell active="best">
        <header className="page-hero">
          <div className="wrap">
            <div className="crumbs">
              <Link href="/">{t('crumbHome')}</Link>
              <span className="sep">/</span>
              <Link href={propertiesHref}>{t('navProps')}</Link>
            </div>
            <h1>{loadFailed ? (isAr ? 'تعذر تحميل الوحدة' : 'Listing temporarily unavailable') : (isAr ? 'الوحدة غير متاحة' : 'Listing not found')}</h1>
            <p className="sub">
              {loadFailed ? (isAr ? 'تعذر التحقق من السجل الآن. حاول مرة أخرى لاحقاً.' : 'We could not check this record right now. Please try again later.') : (isAr ? 'ربما تم بيع الوحدة أو إزالتها. تصفح باقي المعروض.' : 'It may have been sold or withdrawn. Browse the rest of the inventory.')}
            </p>
          </div>
        </header>
        <section className="block">
          <div className="wrap">
            <Link href={propertiesHref} className="btn btn-navy">
              <span>{isAr ? 'كل الوحدات' : 'All listings'}</span> <ArrowRight className="i" />
            </Link>
          </div>
        </section>
      </SiteShell>
    );
  }

  const unitImages = Array.isArray(p.images) ? p.images : [];
  const thumbs = listingPhotoLinks(p.img, unitImages).filter(src => !failedPhotos.includes(src));
  const heroImg = thumbs[0] || '';
  const hero = photo && !failedPhotos.includes(photo) ? photo : heroImg;
  const similar = listings.filter((x) => x.id !== p.id && x.cmp === p.cmp).slice(0, 3);
  const fallback = listings.filter((x) => x.id !== p.id).slice(0, 3);
  const related = similar.length ? similar : fallback;

  return (
    <SiteShell active="best">
      {requestView ? (
        <div
          role="status"
          style={{
            maxWidth: 1100,
            margin: '0 auto',
            padding: '12px 20px',
            borderBottom: '1px solid #e2e8f0',
            fontSize: 14,
            lineHeight: 1.6,
            color: requestView.tone === 'bad' ? '#b3261e' : requestView.tone === 'good' ? '#1a7f37' : '#8a6a12',
          }}
        >
          <b>{requestView.headline}.</b> {requestView.body}
        </div>
      ) : null}
      {/* Print-Only Luxury Brochure Header and Watermark */}
      <style jsx global>{`
        @media print {
          body {
            background: #ffffff !important;
            color: #0f172a !important;
          }
          nav, footer, .page-hero, .gallery-thumbs, .gallery-3d-btn, .mortgage-calc-box, .pdetail-card a, aside .btn {
            display: none !important;
          }
          .pdetail-layout {
            display: block !important;
          }
          .pdetail-head {
            margin-bottom: 24px !important;
          }
          .gallery-main img {
            max-height: 400px !important;
            width: 100% !important;
            object-fit: cover !important;
            border-radius: 8px !important;
          }
          .print-brochure-header {
            display: flex !important;
            justify-content: space-between;
            align-items: center;
            border-bottom: 2px solid #0f172a;
            padding-bottom: 12px;
            margin-bottom: 20px;
          }
        }
        @media screen {
          .print-brochure-header {
            display: none;
          }
        }
      `}</style>

      {/* Print Brochure Header */}
      <div className="print-brochure-header">
        <div>
          <h2 style={{ fontSize: 22, fontWeight: 900, color: '#0f172a', margin: 0 }}>SIERRA ESTATES</h2>
          <span style={{ fontSize: 11, color: '#64748b' }}>Luxury Real Estate Portfolio · New Cairo &amp; North Coast</span>
        </div>
        <div style={{ textAlign: 'right', fontSize: 11, color: '#0f172a' }}>
          <b>Concierge Hotline:</b> <bdi dir="ltr">{SiteConfig.contact.whatsappDisplay}</bdi><br />
          <b>Ref Code:</b> {p.code}
        </div>
      </div>
      {/* Full-Screen Image Lightbox Modal */}
      {lightboxOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'rgba(2, 6, 23, 0.95)',
            backdropFilter: 'blur(20px)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={() => setLightboxOpen(false)}
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            style={{
              position: 'absolute',
              top: 24,
              insetInlineEnd: 24,
              background: 'rgba(255, 255, 255, 0.1)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              color: '#fff',
              borderRadius: '50%',
              width: 40,
              height: 40,
              cursor: 'pointer',
              fontSize: 18,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            ✕
          </button>

          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={thumbs[activeImgIndex] || hero}
            alt="Full view"
            style={{
              maxWidth: '90vw',
              maxHeight: '80vh',
              borderRadius: 16,
              objectFit: 'contain',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
            }}
            onClick={(e) => e.stopPropagation()}
          />

          <div
            style={{
              marginTop: 16,
              display: 'flex',
              alignItems: 'center',
              gap: 16,
              color: '#fff',
              fontSize: 13,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setActiveImgIndex((prev) => (prev > 0 ? prev - 1 : thumbs.length - 1))}
              className="btn btn-ghost"
              style={{ color: '#fff', border: '1px solid rgba(255,255,255,0.2)' }}
            >
              ←
            </button>
            <span>{activeImgIndex + 1} / {thumbs.length}</span>
            <button
              type="button"
              onClick={() => setActiveImgIndex((prev) => (prev < thumbs.length - 1 ? prev + 1 : 0))}
              className="btn btn-ghost"
              style={{ color: '#fff', border: '1px solid rgba(255,255,255,0.2)' }}
            >
              →
            </button>
          </div>
        </div>
      )}

      <header className="page-hero">
        <div className="wrap">
          <div className="crumbs">
            <Link href="/">{t('crumbHome')}</Link>
            <span className="sep">/</span>
            <Link href={propertiesHref}>{t('navProps')}</Link>
            <span className="sep">/</span>
            <span>{typeWord} {inWord} {p.cmp || '—'}</span>
          </div>
        </div>
      </header>

      <section className="block">
        <div className="wrap">
          <div className="pdetail-head rv">
            <h1 className="pdetail-title">{typeWord} {inWord} {p.cmp || '—'}</h1>
            <div className="pdetail-loc">
              <MapPin style={{ width: 15, height: 15 }} />
              <span>{[p.cmp, p.zone].filter(Boolean).join(' · ')}</span>
              <span>·</span>
              <span style={{ fontFamily: 'var(--mono)' }}>{p.code}</span>
            </div>
            {/* THE DATE (2026-12-25). "Listed on" is when the ad went live;
                "Checked on" appears only when a person confirmed the unit is
                still available. Both come from the row, never from a guess:
                a listing with no date prints nothing rather than a made-up
                one. This is the line a buyer uses to judge whether the price
                is current. */}
            {(() => {
              const labels = listingDateLabels(
                { publishedAt: p.listedAt, reconfirmedAt: p.reconfirmedAt },
                isAr ? 'ar' : 'en',
              );
              if (!labels.listed && !labels.checked) return null;
              return (
                <div className="pdetail-date" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                  {labels.listed && <span>{labels.listed}</span>}
                  {labels.checked && <span>· {labels.checked}</span>}
                </div>
              );
            })()}
          </div>

          {/* The unit's own 3D tour, when the row carries one. Rendered from the
              server-read value so the tour is in the first paint, not after the
              client's /api/listings round trip. */}
          {tourUrl ? (
            <div className="rv" style={{ margin: '0 0 18px' }}>
              <VirtualTourViewer
                src={tourUrl}
                poster={hero || undefined}
                title={isAr ? `جولة ثلاثية الأبعاد — ${p.code}` : `3D virtual tour — ${p.code}`}
                subtitle={isAr ? 'جولة داخلية تفاعلية' : 'Interactive walkthrough'}
              />
            </div>
          ) : null}

          <div className="pdetail-layout">
            <div>
              <div className="gallery-main rv" onClick={() => { if (hero) openLightbox(0); }} style={{ cursor: hero ? 'zoom-in' : 'default' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {hero ? <img src={hero} alt={`${typeWord} ${inWord} ${p.cmp || '—'}`} onError={() => setFailedPhotos(v => [...v, hero])} /> : <div style={{ minHeight: 300, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--muted)' }}>{isAr ? 'صور الوحدة غير متاحة حالياً' : 'Unit photos are not available yet'}</div>}
                <div className="gallery-badges flex flex-wrap gap-1.5">
                  {/* THE BADGE ASKS THE SAME QUESTION AS THE PRICE LABEL
                      (2027-01-02). It read `p.mode` on its own, and `p.mode`
                      comes from the detail payload, which prints the row's own
                      word - so on INV-341BF94B82C4 the label said the contract
                      type was unconfirmed while the badge beside it said sale.
                      It reads `offer` now: the one rule in
                      lib/inventory/offer-type.ts, decided once above, and
                      unknown stays unknown instead of being rounded to the
                      row's word. The wording is the label's own, not a new
                      concept. */}
                  <span className={`tag ${offer === 'rent' ? 'rent' : offer === 'sale' ? 'sale' : 'unknown'}`}>
                    {offer === 'rent'
                      ? t('modeRent')
                      : offer === 'sale'
                        ? t('modeSale')
                        : (isAr ? 'نوع التعاقد غير مؤكد' : 'Contract type unconfirmed')}
                  </span>
                </div>

              </div>

              <div className="gallery-thumbs">
                {thumbs.map((src, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setPhoto(src);
                      openLightbox(i);
                    }}
                    style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer' }}
                    aria-label={`Photo ${i + 1}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" loading="lazy" onError={() => setFailedPhotos(v => [...v, src])} />
                  </button>
                ))}
              </div>

              {/* Upfront Essential Metrics */}
              {/* A spec we do not have is left out, not printed as a question mark
                  (2026-12-31). "Beds ?" reads as a broken page to the client, and
                  the row's silence is not something the page can answer. */}
              <div className="specs-grid rv">
                {p.beds > 0 && (
                  <div className="spec-box">
                    <span>{t('beds')}</span>
                    <b><BedDouble style={{ width: 15, height: 15 }} /> {p.beds}</b>
                  </div>
                )}
                {p.bath > 0 && (
                  <div className="spec-box">
                    <span>{t('baths')}</span>
                    <b><Bath style={{ width: 15, height: 15 }} /> {p.bath}</b>
                  </div>
                )}
                {p.area > 0 && (
                  <div className="spec-box">
                    <span>{isAr ? 'المساحة' : 'Area'}</span>
                    <b><Scaling style={{ width: 15, height: 15 }} /> {p.area} m²</b>
                  </div>
                )}
                {p.finishing && (
                  <div className="spec-box">
                    <span>{isAr ? 'التشطيب' : 'Finishing'}</span>
                    <b style={{ color: '#C9A84C' }}><Paintbrush style={{ width: 15, height: 15 }} /> {isAr ? arabicInventoryTerm(p.finishing) : p.finishing}</b>
                  </div>
                )}
                {liveExtra.furnishing && (
                  <div className="spec-box">
                    <span>{isAr ? 'الفرش' : 'Furnishing'}</span>
                    <b>{isAr ? arabicInventoryTerm(liveExtra.furnishing) : liveExtra.furnishing}</b>
                  </div>
                )}
                {p.availability && (
                  <div className="spec-box">
                    <span>{isAr ? 'الجاهزية' : 'Availability'}</span>
                    <b style={{ color: '#10B981' }}><CheckCircle2 style={{ width: 15, height: 15 }} /> {p.availability}</b>
                  </div>
                )}
                {p.area > 0 && (p.egpM > 0 || p.usd > 0) && (
                  <div className="spec-box">
                    <span>{isAr ? 'سعر المتر' : 'Price / m²'}</span>
                    <b style={{ color: '#C9A84C' }}>
                      {Math.round(
                        (p.egpM ? p.egpM * 1_000_000 : (p.usd || 0) * 48.65) / p.area
                      ).toLocaleString()} EGP
                    </b>
                  </div>
                )}
              </div>

              <Reveal className="pdetail-desc">
                <h2 style={{ fontFamily: 'var(--display)', fontSize: 24, margin: '28px 0 10px' }}>
                  {isAr ? 'عن الوحدة' : 'About this unit'}
                </h2>
                <p style={{ color: 'var(--muted)', maxWidth: '68ch' }}>
                  {isAr
                    ? `${arabicPropertyType(p.type)} بمساحة ${p.area > 0 ? p.area : '—'} م² في ${p.cmp || '—'}${p.zone ? `، ${p.zone}` : ''}.${p.beds > 0 ? ` تضم ${p.beds} غرف نوم و${p.bath > 0 ? p.bath : '—'} حمامات.` : ''}${p.ai > 0 ? ` ومصنّفة ${p.ai.toFixed(1)} على مؤشر سييرا للذكاء العقاري بناءً على السعر مقارنة بالمثيل، ومعدل النمو، والطلب الحالي.` : ''}`
                    : `A ${p.area > 0 ? p.area : '—'} m² ${p.type ? p.type.toLowerCase() : 'property'} in ${p.cmp || '—'}${p.zone ? `, ${p.zone}` : ''}.${p.beds > 0 ? ` ${p.beds} bedrooms and ${p.bath > 0 ? p.bath : '—'} bathrooms.` : ''}${p.ai > 0 ? ` Scored ${p.ai.toFixed(1)} on the Sierra intelligence index against live comparables, growth rate and current demand.` : ''}`}
                </p>
                {liveExtra.description && (
                  <p style={{ color: 'var(--text)', maxWidth: '68ch', marginTop: 12, lineHeight: 1.75, whiteSpace: 'pre-line' }}>
                    {liveExtra.description}
                  </p>
                )}

                {/* Mortgage & Investment Yield Analyzer */}
                <div
                  className="mortgage-calc-box"
                  style={{
                    marginTop: 28,
                    padding: 20,
                    borderRadius: 16,
                    background: 'rgba(15, 23, 42, 0.65)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    backdropFilter: 'blur(16px)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#fff', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>🧮</span> {isAr ? 'حاسبة التمويل والعائد الاستثماري' : 'Mortgage & Investment Yield Analyzer'}
                    </h3>
                    <span style={{ fontSize: 11, color: '#34D399', fontWeight: 600, padding: '2px 8px', borderRadius: 6, background: 'rgba(52, 211, 153, 0.1)' }}>
                      {isAr ? 'تحليل لحظي' : 'Live Calculation'}
                    </span>
                  </div>

                  {(() => {
                    // §21 no-fabrication: the analyzer needs a REAL price.
                    // Without one it says so — it never computes from a
                    // invented 12M EGP base.
                    const hasBasePrice = p.egpM > 0 || p.usd > 0;
                    if (!hasBasePrice) {
                      return (
                        <div style={{ fontSize: 12.5, color: 'var(--muted)', padding: '6px 2px' }}>
                          {isAr
                            ? 'السعر غير متاح لهذه الوحدة — لا يمكن احتساب التمويل أو العائد الاستثماري بدقة. تواصل معنا للحصول على التسعيرة المحدثة.'
                            : 'No price on file for this unit — mortgage and yield figures cannot be calculated honestly. Contact us for the current asking price.'}
                        </div>
                      );
                    }
                    const baseEGP = p.egpM ? p.egpM * 1_000_000 : p.usd * 48.65;
                    const downPayment = (baseEGP * 30) / 100;
                    const financedAmount = baseEGP - downPayment;
                    const monthlyMortgage = Math.round((financedAmount * (1 + 0.12 * 7)) / (7 * 12));
                    const estMonthlyRent = Math.round((baseEGP * 0.085) / 12);
                    const netMonthlyCarry = monthlyMortgage - estMonthlyRent;

                    return (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, fontSize: 12.5 }}>
                        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(255,255,255,0.05)' }}>
                          <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>{isAr ? 'المقدم التقديري (30%)' : 'Down Payment (30%)'}</span>
                          <strong style={{ fontSize: 15, color: '#5FC9FF', fontFamily: 'var(--mono)' }}>
                            {(downPayment / 1_000_000).toFixed(2)}M EGP
                          </strong>
                        </div>
                        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(255,255,255,0.05)' }}>
                          <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>{isAr ? 'القسط الشهري (7 سنوات)' : 'Monthly Payment (7 Yrs)'}</span>
                          <strong style={{ fontSize: 15, color: '#fff', fontFamily: 'var(--mono)' }}>
                            {monthlyMortgage.toLocaleString()} EGP
                          </strong>
                        </div>
                        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(255,255,255,0.05)' }}>
                          <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>{isAr ? 'الإيجار المتوقع شهرياً' : 'Est. Monthly Rent'}</span>
                          <strong style={{ fontSize: 15, color: '#34D399', fontFamily: 'var(--mono)' }}>
                            +{estMonthlyRent.toLocaleString()} EGP
                            {/* The assumption sits beside the number, at the
                                number's own size (2026-12-24). An estimate built
                                from one flat percentage is read as a calculation
                                unless it says what it assumed, and this one
                                assumes 8.5%: estMonthlyRent is baseEGP * 0.085 / 12. */}
                            <span style={{ fontSize: 15, color: 'var(--muted)', fontWeight: 400, display: 'block' }}>
                              {isAr ? 'عائد إيجار مفترض ٨٫٥٪' : '8.5% assumed rent yield'}
                            </span>
                          </strong>
                        </div>
                        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(255,255,255,0.05)' }}>
                          <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>{isAr ? 'صافي التكلفة الشهرية' : 'Net Monthly Carry'}</span>
                          <strong style={{ fontSize: 15, color: '#FCD34D', fontFamily: 'var(--mono)' }}>
                            {netMonthlyCarry.toLocaleString()} EGP/mo
                          </strong>
                        </div>
                        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(255,255,255,0.05)' }}>
                          <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>{isAr ? 'العائد الصافي (Cap Rate)' : 'Net Cap Rate / Yield'}</span>
                          <strong style={{ fontSize: 15, color: '#38BDF8', fontFamily: 'var(--mono)' }}>
                            {p.yield ? `${p.yield}%` : (isAr ? 'غير متاح' : 'N/A')}
                          </strong>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Institutional Real Estate Intelligence, Legal Due Diligence & Closing Simulation */}
                <PropertyIntelligenceDossier
                  priceEGP={p.egpM ? p.egpM * 1_000_000 : (p.usd ? p.usd * 48.65 : 0)}
                  areaSqm={p.area || 0}
                  compound={p.cmp || ''}
                  propertyType={p.type || ''}
                  isRent={offer === 'rent'}
                  isAr={isAr}
                  code={p.code}
                  confirmedOfferType={hasConfirmedOfferType(offer)}
                />
              </Reveal>
            </div>

            {/* Sticky booking rail */}
            <aside>
              <div className="pdetail-cta luxury-inst-card rv">
                {(() => {
                  // §21: honest price — "Price on request" when unknown,
                  // never an invented 10M EGP figure.
                  const rawPrice = p.price || (p.egpM ? p.egpM * 1_000_000 : (p.usd ? p.usd * 48.65 : 0));
                  const hasPrice = rawPrice > 0;
                  const formattedEgpPrice = hasPrice
                    ? `${Math.round(rawPrice).toLocaleString()} EGP${offer === 'rent' ? '/mo' : ''}`
                    : (isAr ? 'السعر عند الطلب' : 'Price on request');

                  return (
                    <>
                      <div className="pd-price font-mono font-bold" style={{ color: '#C9A84C' }}>
                        {formattedEgpPrice}
                      </div>
                      <div style={{ color: 'var(--muted)', fontSize: 12.5, marginBottom: 12 }}>
                        {offer === 'rent'
                          ? (isAr ? 'إيجار شهري' : 'Monthly Rent')
                          : offer === 'sale'
                            ? (isAr ? 'سعر البيع الإجمالي (معلن)' : 'Asking Price')
                            : (isAr ? 'السعر المعلن — نوع التعاقد غير مؤكد' : 'Advertised price — offer type not confirmed')}
                      </div>

                      {/* EGP only, and only when the row carries an EGP price.
                          The fallback used to convert p.usd back at a hardcoded
                          48.65 - a second fixed rate, in the client, producing
                          a pound figure nobody quoted (2026-12-31). */}
                      {p.egpM > 0 && (
                        <div style={{ marginBottom: 16 }}>
                          <CurrencyGoldSelector basePriceEGP={p.egpM * 1_000_000} />
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          const event = new CustomEvent('sierra:add-to-shortlist', {
                            detail: {
                              id: p.code || p.id,
                              code: p.code,
                              compound: p.cmp,
                              type: p.type,
                              price: formattedEgpPrice,
                              img: p.img,
                            },
                          });
                          window.dispatchEvent(event);
                        }}
                        className="btn btn-ghost"
                        style={{
                          width: '100%',
                          justifyContent: 'center',
                          fontSize: 13,
                          border: '1px solid rgba(201, 168, 76, 0.4)',
                          color: '#C9A84C',
                          marginBottom: 10,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontWeight: 700,
                        }}
                      >
                        <span>✨</span>
                        <span>{isAr ? 'إضافة إلى سلة المعاينة VIP' : 'Add to VIP Viewing Basket'}</span>
                      </button>

                      <a
                        className="btn btn-pri"
                        style={{
                          width: '100%',
                          justifyContent: 'center',
                          marginBottom: 10,
                          background: '#25D366',
                          borderColor: '#25D366',
                          color: '#FFFFFF',
                          fontWeight: 700,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                        }}
                        href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(
                          isAr
                            ? `مرحباً سييرا العقارية، أود الاستفسار وحجز موعد معاينة خاصة للوحدة [${p.code}] في ${p.cmp} (${formattedEgpPrice}).`
                            : `Hello Sierra Estates — I would like to book a private viewing tour for unit [${p.code}] in ${p.cmp} (${formattedEgpPrice}).`
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Phone className="i" />
                        <span>{isAr ? 'حجز واستفسار فوري (واتساب)' : 'Instant WhatsApp Inquiry & Tour'}</span>
                      </a>
                    </>
                  );
                })()}
                <a
                  className="btn btn-navy"
                  style={{ width: '100%', justifyContent: 'center', marginBottom: 10 }}
                  href={`tel:${SiteConfig.contact.whatsappE164}`}
                >
                  <Phone className="i" />
                  <span>{isAr ? 'اتصل بالمستشار' : 'Call an advisor'}</span>
                </a>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="btn btn-ghost"
                  style={{ width: '100%', justifyContent: 'center', fontSize: 12, border: '1px solid var(--line)', marginBottom: 8 }}
                >
                  <FileText className="i" style={{ width: 14, height: 14 }} />
                  <span>{isAr ? 'تحميل البروشور (PDF)' : 'Download PDF Brochure'}</span>
                </button>
                {/* Phase 8 — real viewing request flow (replaces the old
                    hardcoded-date .ics download, which fabricated a slot) */}
                <button
                  type="button"
                  onClick={() => setShowViewingForm((v) => !v)}
                  className="btn btn-navy"
                  style={{ width: '100%', justifyContent: 'center', fontSize: 12, marginBottom: showViewingForm ? 6 : 8 }}
                >
                  <Calendar className="i" style={{ width: 14, height: 14 }} />
                  <span>{isAr ? 'طلب موعد معاينة' : 'Request a Viewing'}</span>
                </button>
                {showViewingForm && (
                  <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 14, marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {viewingResult?.ok ? (
                      <>
                        <p style={{ fontSize: 12.5, color: '#0f9d76', fontWeight: 700, margin: 0 }}>
                          {isAr ? `✓ تم استلام طلبك لموعد ${viewingResult.date} — سيتواصل الفريق للتأكيد.` : `✓ Request received for ${viewingResult.date} — our team will confirm shortly.`}
                        </p>
                        <a className="btn btn-pri" href={viewingResult.whatsappConfirmUrl} target="_blank" rel="noopener noreferrer" style={{ width: '100%', justifyContent: 'center', fontSize: 12, background: '#25D366', borderColor: '#25D366', color: '#fff' }}>
                          {isAr ? 'تأكيد عبر واتساب' : 'Confirm via WhatsApp'}
                        </a>
                        <a className="btn btn-ghost" href={viewingResult.calendarLink} target="_blank" rel="noopener noreferrer" style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}>
                          <Calendar className="i" style={{ width: 14, height: 14 }} />
                          <span>{isAr ? 'أضف إلى تقويم جوجل' : 'Add to Google Calendar'}</span>
                        </a>
                      </>
                    ) : (
                      <>
                        {viewingResult && !viewingResult.ok && (
                          <p style={{ fontSize: 12, color: '#c75a4e', margin: 0 }} role="alert">⚠ {viewingResult.error}</p>
                        )}
                        <input type="date" value={viewingDate} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setViewingDate(e.target.value)} aria-label={isAr ? 'التاريخ المفضل' : 'Preferred date'} style={{ fontSize: 12 }} />
                        <select value={viewingTime} onChange={(e) => setViewingTime(e.target.value)} aria-label={isAr ? 'الوقت المفضل' : 'Preferred time'} style={{ fontSize: 12 }}>
                          <option value="morning">{isAr ? 'صباحاً (10ص - 12م)' : 'Morning (10:00–12:00)'}</option>
                          <option value="afternoon">{isAr ? 'ظهراً (12م - 3م)' : 'Afternoon (12:00–15:00)'}</option>
                          <option value="sunset">{isAr ? 'العصر (3م - 6م)' : 'Late afternoon (15:00–18:00)'}</option>
                        </select>
                        <input type="text" value={visitorName} onChange={(e) => setVisitorName(e.target.value)} placeholder={isAr ? 'الاسم' : 'Your name'} aria-label={isAr ? 'الاسم' : 'Your name'} style={{ fontSize: 12 }} maxLength={100} />
                        <input type="tel" value={visitorPhone} onChange={(e) => setVisitorPhone(e.target.value)} placeholder={isAr ? 'رقم الهاتف / واتساب' : 'Phone / WhatsApp'} aria-label={isAr ? 'رقم الهاتف' : 'Phone number'} style={{ fontSize: 12 }} maxLength={20} />
                        <button type="button" className="btn btn-gold" onClick={submitViewingRequest} disabled={viewingSubmitting} style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}>
                          {viewingSubmitting ? (isAr ? 'جاري الإرسال…' : 'Submitting…') : isAr ? 'إرسال طلب المعاينة' : 'Send viewing request'}
                        </button>
                        <p style={{ fontSize: 10.5, color: 'var(--muted)', margin: 0 }}>
                          {isAr ? 'يُسجَّل الطلب في نظامنا ويصل تنبيه فوري لفريق العمليات.' : 'Creates a real request in our system and instantly alerts our operations team.'}
                        </p>
                      </>
                    )}
                  </div>
                )}
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${[p.cmp, p.zone].filter(Boolean).join(' ')} Egypt`.trim())}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost"
                  style={{ width: '100%', justifyContent: 'center', fontSize: 12, border: '1px solid var(--line)', marginTop: 8 }}
                >
                  <MapPin className="i" style={{ width: 14, height: 14, color: '#38BDF8' }} />
                  <span>{isAr ? 'اتجاهات الموقع (Google Maps)' : 'Live Route Directions (Google Maps)'}</span>
                </a>

                {/* Unit-referenced demand flow (migration 20261211_063): the
                    smart request form pre-carries THIS unit's code, so the
                    inquiry lands with inquiries.listing_id filled and "most
                    requested units" becomes answerable at the source. */}
                <a
                  href={`/request?listing=${encodeURIComponent(p.code || String(id))}`}
                  className="btn btn-ghost"
                  style={{ width: '100%', justifyContent: 'center', fontSize: 12, border: '1px solid var(--line)', marginTop: 8 }}
                >
                  <Send className="i" style={{ width: 14, height: 14 }} />
                  <span>{isAr ? 'استفسار عام عن هذه الوحدة' : 'General inquiry about this unit'}</span>
                </a>

                {/* No staff name (2026-12-31). The public payload no longer
                    carries one: an advisor is a role here, not a person, and a
                    name on the page is a name a buyer can ring around. */}
                <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="av" style={{ width: 36, height: 36, display: 'grid', placeItems: 'center', borderRadius: '50%', background: 'var(--navy)', color: '#fff', fontSize: 12, fontWeight: 700 }}>
                    <Headset style={{ width: 16, height: 16 }} />
                  </span>
                  <span style={{ fontSize: 12.5 }}>
                    <b style={{ display: 'block' }}>{isAr ? 'مستشار سييرا إيستيتس' : 'Sierra Estates advisory'}</b>
                    <span style={{ color: 'var(--muted)' }}>{isAr ? 'مستشار عقاري' : 'Listing advisor'}</span>
                  </span>
                </div>
              </div>
            </aside>
          </div>

          {/* Similar listings */}
          <Reveal className="sec-head" >
            <div>
              <h2>{isAr ? 'وحدات مشابهة' : 'Similar listings'}</h2>
              <p>{isAr ? 'اختيارات قريبة في نفس النطاق.' : 'Close matches in the same range.'}</p>
            </div>
          </Reveal>
          <div className="grid-props">
            {related.map((r, i) => <PropertyCard key={r.id} p={r} i={i} unitBasePath={unitBasePath} />)}
          </div>
        </div>
      </section>
    </SiteShell>
  );
}
