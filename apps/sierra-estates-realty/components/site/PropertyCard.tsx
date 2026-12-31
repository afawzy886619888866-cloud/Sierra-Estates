'use client';

/**
 * Sierra Estates · Luxury Institutional Property Card
 * Adheres to Apple-Standard Clarity and Strict Luxury Institutional Guidelines:
 * - Brand Signature Palette: Deep Royal Navy (#0A1628), Accent Gold (#C9A84C), Ivory/Off-White (#F8F9FA)
 * - Upfront Essential Metrics: Price (EGP with commas), Location/Compound, Rooms, Area (m²), Finishing, Availability
 * - Verified Unit Badges: Direct Owner & Verified Fresh
 * - Instant WhatsApp floating/card CTA & interactive VIP viewing triggers
 * - High-res image carousel navigation
 */
import React, { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  Heart,
  MapPin,
  BedDouble,
  Bath,
  Scaling,
  TrendingUp,
  ShieldCheck,
  ArrowUpRight,
  ExternalLink,
  Phone,
  Paintbrush,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Leaf,
  Zap,
} from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';
import { GsapMagnetic } from './GsapAnimations';
import { getEcoSmartTagMeta } from '@/lib/services/listing-normalize';
import { isStockPhotoUrl } from '@/lib/site/luxury-images';
import { SiteConfig } from '@/lib/config';
import { listingDateLabels } from '@/lib/inventory/freshness';
import { migrateMediaUrl } from '@/lib/media/remote-media';
import { isSupabaseStorageUrl } from '@/lib/media/r2-url';

// AI scores are optional on public inventory units (anti-fabrication rule 5:
// hide rather than synthesize). Never dereference an undefined score — render
// an honest placeholder instead of crashing the whole page.
const fmtAi = (ai: unknown): string =>
  Number.isFinite(Number(ai)) && Number(ai) > 0 ? Number(ai).toFixed(1) : '—';

export interface CardListing {
  id: number | string;
  code: string;
  cmp: string;
  zone: string;
  type: string;
  beds: number;
  bath: number;
  area: number;
  egpM: number;
  usd: number;
  ai: number;
  tag: string | null;
  mode: string;
  agent: string;
  /** Free-text age string. Legacy: live rows do not set it, and it is no
   *  longer rendered — the card prints the real date instead. */
  ago?: string;
  /** When the ad went live (published_at). The date the card prints. */
  listedAt?: string | null;
  /** Last human confirmation that the unit is still available. */
  reconfirmedAt?: string | null;
  img: string;
  whatsapp?: string;
  segment?: string;
  yield?: number;
  finishing?: string;
  availability?: string;
  ownerType?: 'owner' | 'broker' | string;
  isDirectOwner?: boolean;
  verifiedFresh?: boolean;
  images?: string[];
  price?: number;
  /** Eco & Smart compound classification tags */
  tags?: string[];
  /** true when the displayed image is curated catalog imagery, not a real
   *  photo of this unit (§21: never imply unverified photos are the unit). */
  imgCurated?: boolean;
}

export type PropertyCardVariant = 'showcase' | 'compact' | 'bento' | 'editorial';

export interface PropertyCardProps {
  p: CardListing;
  i?: number;
  onLocate?: (compoundName: string) => void;
  variant?: PropertyCardVariant;
  className?: string;
  /**
   * Where this card points. The Arabic tree renders the same card, and until
   * 2026-12-31 it always pointed at /property/<id>: an Arabic reader browsed in
   * Arabic and finished in English. Defaults to the English path so a caller
   * that does not care about language keeps working unchanged.
   */
  unitBasePath?: string;
}

export default function PropertyCard({
  p,
  i = 0,
  onLocate,
  variant = 'showcase',
  className = '',
  unitBasePath = '/property',
}: PropertyCardProps) {
  const { t, isAr } = useSite();
  const [liked, setLiked] = useState(false);
  const [activeImgIndex, setActiveImgIndex] = useState(0);

  const initials = (p.agent || 'Sierra Advisor').split(' ').map((w) => w[0]).join('');
  const href = `${unitBasePath}/${p.id}`;

  // Image list for carousel
  const imgCuratedBadge = p.imgCurated ? (
    <span
      className="tag"
      title={isAr ? 'صورة تعبيرية من الكتالوج — صور الوحدة الفعلية قيد التحقق' : 'Representative catalog imagery — actual unit photos pending verification'}
      style={{ background: 'rgba(15,23,42,0.85)', color: '#e2e8f0', display: 'inline-flex', alignItems: 'center', gap: 4 }}
    >
      {isAr ? 'صورة تعبيرية' : 'Representative'}
    </span>
  ) : null;

  const sanitizeCardImg = (url?: string | null): string => {
    const mapped = migrateMediaUrl(url);
    if (!mapped || isSupabaseStorageUrl(mapped)) return '';
    return mapped;
  };
  const safeHeroImg = sanitizeCardImg(p.img);
  const validImages = Array.isArray(p.images)
    ? p.images
        .map((x) => (typeof x === 'string' ? sanitizeCardImg(x) : ''))
        .filter(
          (x) =>
            x.startsWith('http') &&
            !isStockPhotoUrl(x) &&
            !x.includes('placeholder') &&
            !x.includes('stock')
        )
    : [];
  const imageList = validImages.length > 0 ? validImages : [safeHeroImg].filter(Boolean);
  const currentImg = imageList[activeImgIndex] || safeHeroImg;

  const handleNextImg = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveImgIndex((prev) => (prev + 1) % imageList.length);
  };

  const handlePrevImg = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveImgIndex((prev) => (prev - 1 + imageList.length) % imageList.length);
  };

  // Price calculations: EGP with commas — §21 no-fabrication:
  // a price is shown ONLY when the record carries one (price/egpM/usd);
  // otherwise "Price on request". Never 35,000 EGP / 8.5M invented numbers.
  const isRent = p.mode === 'rent';
  let rawPrice = p.price || 0;
  if (!rawPrice || rawPrice <= 0) {
    if (p.egpM && p.egpM > 0) rawPrice = Math.round(p.egpM * 1_000_000);
    else if (p.usd && p.usd > 0) rawPrice = Math.round(p.usd * (isRent ? 50 : 48.65));
  }
  const hasPrice = rawPrice > 0;
  const formattedEgpPrice = hasPrice
    ? `${Math.round(rawPrice).toLocaleString()} EGP${isRent ? '/mo' : ''}`
    : (isAr ? 'السعر عند الطلب' : 'Price on request');

  // Price/m² only meaningful when BOTH price and area are known
  const sqmPrice = hasPrice && p.area && p.area > 0 ? Math.round(rawPrice / p.area) : 0;
  const sqmPriceFormatted = sqmPrice > 0 ? sqmPrice.toLocaleString() : '—';
  // Investment metrics ONLY from real data — never 10.4%/9.1% defaults
  const estYield = p.yield && p.yield > 0 ? p.yield : undefined;
  const paybackYears = estYield ? (100 / estYield).toFixed(1) : undefined;
  const hasAi = Number.isFinite(Number(p.ai)) && Number(p.ai) > 0;
  const isUnderpriced = hasAi && Number(p.ai) >= 9.3;

  // Institutional Verified Badges
  const isDirectOwner = Boolean(
    p.isDirectOwner ||
    p.ownerType === 'owner' ||
    p.ownerType === 'direct_owner' ||
    p.tag?.toLowerCase().includes('owner') ||
    String(p.code || '').startsWith('DO-')
  );

  // THE "VERIFIED FRESH" BADGE IS GONE (2026-12-25).
  //
  // It was decided by substring-matching the free-text `ago` string for
  // "d ago" / "h ago" / "verified" — a string live rows do not even set. That
  // is the site claiming freshness from text, which is the same class of error
  // as a compound column that holds a pasted listing title: something that
  // looks like an answer and is not.
  //
  // A card now prints the real date (below) or prints nothing. Two claims
  // about the same fact, one of them unearned, is worse than one claim that
  // can be checked.
  const dateLabels = listingDateLabels(
    { publishedAt: p.listedAt, reconfirmedAt: p.reconfirmedAt },
    isAr ? 'ar' : 'en',
  );
  const dateLine = dateLabels.listed ? (
    <span className="pcard-date" title={dateLabels.checked ?? undefined}>
      {dateLabels.listed}
      {dateLabels.checked ? ` · ${dateLabels.checked}` : ''}
    </span>
  ) : null;

  // §21: finishing/availability are shown only when the record carries them —
  // no invented "Fully Finished" grades or "Available now" claims.
  const finishing = p.finishing || '';
  const availability = p.availability || '';

  // WhatsApp quick inquiry trigger
  const waInquiry = `https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(
    isAr
      ? `مرحباً سييرا العقارية، أود الاستفسار عن الوحدة [${p.code}] في ${p.cmp || '—'} بسعر (${formattedEgpPrice}). هل هي متاحة للمعاينة الخاصة؟`
      : `Hello Sierra Estates, I would like to inquire about unit [${p.code}] in ${p.cmp || '—'} (${formattedEgpPrice}). Is it available for a private viewing?`
  )}`;

  const handleShortlistTrigger = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (typeof window !== 'undefined') {
      const event = new CustomEvent('sierra:add-to-shortlist', {
        detail: {
          id: p.code || p.id,
          code: p.code,
          compound: p.cmp,
          type: p.type,
          price: formattedEgpPrice,
          img: currentImg,
        },
      });
      window.dispatchEvent(event);
    }
  };

  const renderEcoTags = (max = 2) => {
    if (!Array.isArray(p.tags) || p.tags.length === 0) return null;
    const visible = p.tags.slice(0, max);
    return (
      <div className="eco-tags-chips flex flex-wrap gap-1 mt-1.5" role="list" aria-label={isAr ? 'ميزات بيئية وذكية' : 'Eco & Smart Features'}>
        {visible.map((tagId) => {
          const meta = getEcoSmartTagMeta(tagId);
          if (!meta) return null;
          return (
            <span
              key={tagId}
              className="eco-tag-chip inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium tracking-wide"
              style={{
                background: meta.category === 'eco' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(59, 130, 246, 0.12)',
                color: meta.category === 'eco' ? '#10B981' : '#60A5FA',
                border: `1px solid ${meta.category === 'eco' ? 'rgba(16, 185, 129, 0.3)' : 'rgba(59, 130, 246, 0.3)'}`,
              }}
            >
              {meta.category === 'eco' ? (
                <Leaf style={{ width: 10, height: 10 }} />
              ) : (
                <Zap style={{ width: 10, height: 10 }} />
              )}
              <span>{isAr ? meta.labelAr : meta.labelEn}</span>
            </span>
          );
        })}
        {p.tags.length > max && (
          <span className="text-[10px] text-slate-400 font-mono py-0.5">+{p.tags.length - max}</span>
        )}
      </div>
    );
  };

  /* ─────────────────────────────────────────────────────────────────
   * 1. COMPACT / EXECUTIVE HORIZONTAL CARD VARIANT
   * ───────────────────────────────────────────────────────────────── */
  if (variant === 'compact') {
    return (
      <article
        className={`pcard pcard-compact luxury-inst-card rv d${(i % 3) + 1} ${className}`}
        data-type={p.type}
        data-mode={p.mode}
      >
        <div className="photo relative group">
          <Link href={href}>
            <Image
              src={currentImg}
              alt={`${p.type} in ${p.cmp}`}
              fill
              sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 400px"
              loading="lazy"
              style={{ objectFit: 'cover' }}
            />
          </Link>

          {/* Verified Unit Badges */}
          <div className="badges flex flex-wrap gap-1.5">
            {imgCuratedBadge}
            {isDirectOwner && (
              <span className="tag" style={{ background: '#0A1628', color: '#C9A84C', border: '1px solid rgba(201,168,76,0.5)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ShieldCheck style={{ width: 11, height: 11 }} />
                <span>{isAr ? 'مالك مباشر' : 'Direct Owner'}</span>
              </span>
            )}
            {p.tag && <span className="tag featured">{p.tag}</span>}
            <span className={`tag ${p.mode === 'rent' ? 'rent' : 'sale'}`}>
              {p.mode === 'rent' ? t('modeRent') : t('modeSale')}
            </span>
          </div>

          <div className="price-float font-mono font-bold">{formattedEgpPrice}</div>
          <div
            className="ai-score"
            title={`Sierra Intelligence Score: ${fmtAi(p.ai)}/10${estYield ? `\n• Est. Net Yield: ${estYield}%` : ''}`}
          >
            AI {fmtAi(p.ai)}
          </div>
        </div>

        <div className="body">
          <div>
            <div className="ptype flex items-center justify-between">
              <span>{p.code} · {p.type || '—'}</span>
              {availability && <span className="text-[10px] text-[#C9A84C] font-semibold">{availability}</span>}
            </div>
            <h3><Link href={href}>{p.type || (isAr ? 'وحدة عقارية' : 'Property')} in {p.cmp || '—'}</Link></h3>
            <div className="addr">
              <MapPin className="i" style={{ color: '#C9A84C', flexShrink: 0 }} />
              <span>{[p.cmp, p.zone].filter(Boolean).join(', ')}</span>
            </div>
          </div>

          {/* Upfront Essential Metrics */}
          <div className="specs">
            <div><BedDouble className="i" /><b>{p.beds > 0 ? p.beds : '—'}</b><span>{t('beds')}</span></div>
            <div><Bath className="i" /><b>{p.bath > 0 ? p.bath : '—'}</b><span>{t('baths')}</span></div>
            <div><Scaling className="i" /><b>{p.area > 0 ? p.area : '—'}</b><span>m²</span></div>
            <div className="spec-sqm" style={{ color: '#C9A84C', fontWeight: 600 }}>
              <b>{sqmPriceFormatted}</b>
              <span>{isAr ? 'ج/م²' : 'EGP/m²'}</span>
            </div>
          </div>

          {renderEcoTags(2)}

          <div className="foot" style={{ marginTop: 'auto', background: 'transparent', padding: '10px 0 0', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            <div className="agent">
              <span className="av">{initials}</span>
              <small><b>{p.agent}</b>{dateLine}</small>
            </div>
            <div className="foot-icons flex items-center gap-2">
              <a
                href={waInquiry}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="pcard-btn-whatsapp"
                style={{ padding: '4px 8px', fontSize: 11 }}
                title="Instant WhatsApp Inquiry"
              >
                <Phone style={{ width: 12, height: 12 }} />
                <span>WhatsApp</span>
              </a>
              <Link href={href} className="btn-details-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700, color: '#C9A84C', textDecoration: 'none' }}>
                <span>{isAr ? 'التفاصيل' : 'Details'}</span>
                <ArrowUpRight style={{ width: 14, height: 14 }} />
              </Link>
            </div>
          </div>
        </div>
      </article>
    );
  }

  /* ─────────────────────────────────────────────────────────────────
   * 2. BENTO / FINANCIAL INVESTOR CARD VARIANT
   * ───────────────────────────────────────────────────────────────── */
  if (variant === 'bento') {
    return (
      <article
        className={`pcard pcard-bento luxury-inst-card rv d${(i % 3) + 1} ${className}`}
        data-type={p.type}
        data-mode={p.mode}
      >
        <div className="photo relative group" style={{ height: 180 }}>
          <Link href={href}>
            <Image
              src={currentImg}
              alt={`${p.type} in ${p.cmp}`}
              fill
              sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 400px"
              loading="lazy"
              style={{ objectFit: 'cover' }}
            />
          </Link>
          <div className="badges">
            {imgCuratedBadge}
            {estYield && (
              <span className="tag" style={{ background: '#059669', color: '#fff', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <TrendingUp style={{ width: 12, height: 12 }} />
                {estYield}% {isAr ? 'عائد' : 'Yield'}
              </span>
            )}
            {isDirectOwner && (
              <span className="tag" style={{ background: '#0A1628', color: '#C9A84C', border: '1px solid rgba(201,168,76,0.5)' }}>
                <ShieldCheck style={{ width: 11, height: 11, display: 'inline' }} /> {isAr ? 'مالك مباشر' : 'Direct Owner'}
              </span>
            )}
            <span className={`tag ${p.mode === 'rent' ? 'rent' : 'sale'}`}>
              {p.mode === 'rent' ? t('modeRent') : t('modeSale')}
            </span>
          </div>
          <div className="price-float font-mono font-bold">{formattedEgpPrice}</div>
          <div className="ai-score">AI {fmtAi(p.ai)}</div>
        </div>

        <div className="body" style={{ padding: '16px' }}>
          <div className="flex items-center justify-between">
            <div className="ptype">{p.code} · {p.type || '—'}</div>
            <span
              className="text-[10px] font-mono px-2 py-0.5 rounded-full font-bold"
              style={{
                background: isUnderpriced ? 'rgba(16, 185, 129, 0.15)' : 'rgba(201, 168, 76, 0.15)',
                color: isUnderpriced ? '#34d399' : '#C9A84C',
                border: `1px solid ${isUnderpriced ? 'rgba(16, 185, 129, 0.35)' : 'rgba(201, 168, 76, 0.35)'}`,
              }}
            >
              {hasAi
                ? (isUnderpriced ? (isAr ? 'أقل من السوق' : 'Underpriced') : (isAr ? 'قيمة عادلة' : 'Fair Value'))
                : (isAr ? 'غير مقيّم' : 'Not scored')}
            </span>
          </div>

          <h3><Link href={href}>{p.type || (isAr ? 'وحدة عقارية' : 'Property')} in {p.cmp || '—'}</Link></h3>
          <div className="addr"><MapPin className="i" /> {[p.cmp, p.zone].filter(Boolean).join(', ')}</div>

          {renderEcoTags(2)}

          {/* Bento Financial Metrics */}
          <div className="bento-grid">
            <div className="bento-metric-cell">
              <span className="metric-lbl">{isAr ? 'عائد الإيجار' : 'Net Cap Rate'}</span>
              <span className="metric-val" style={{ color: '#34d399' }}>{estYield ? `${estYield}%` : '—'}</span>
            </div>
            <div className="bento-metric-cell">
              <span className="metric-lbl">{isAr ? 'فترة الاسترداد' : 'Est. Payback'}</span>
              <span className="metric-val">{paybackYears ? `${paybackYears} ${isAr ? 'سنة' : 'Yrs'}` : '—'}</span>
            </div>
            <div className="bento-metric-cell">
              <span className="metric-lbl">{isAr ? 'سعر المتر' : 'Price / m²'}</span>
              <span className="metric-val spec-sqm" style={{ color: '#C9A84C' }}>{sqmPriceFormatted}</span>
            </div>
            <div className="bento-metric-cell">
              <span className="metric-lbl">{isAr ? 'التشطيب' : 'Finishing'}</span>
              <span className="metric-val text-[11px] truncate">{finishing || '—'}</span>
            </div>
          </div>
        </div>

        <div className="foot">
          <div className="agent">
            <span className="av">{initials}</span>
            <small><b>{p.agent}</b>{dateLine}</small>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={waInquiry}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="pcard-btn-whatsapp group"
              style={{ padding: '6px 11px', fontSize: 11 }}
            >
              <Phone style={{ width: 12, height: 12 }} className="transition-transform duration-300 group-hover:scale-110" />
              <span>WhatsApp</span>
            </a>
            <Link
              href={href}
              className="pcard-btn-deal group"
            >
              <span>{isAr ? 'تحليل الاستثمار' : 'Analyze Deal'}</span>
              <ArrowUpRight style={{ width: 14, height: 14 }} className="transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          </div>
        </div>
      </article>
    );
  }

  /* ─────────────────────────────────────────────────────────────────
   * 3. EDITORIAL / ARCHITECTURAL QUIET LUXURY CARD VARIANT
   * ───────────────────────────────────────────────────────────────── */
  if (variant === 'editorial') {
    return (
      <article
        className={`pcard pcard-editorial luxury-inst-card rv d${(i % 3) + 1} ${className}`}
        data-type={p.type}
        data-mode={p.mode}
      >
        <div className="photo" style={{ height: 230 }}>
          <Link href={href}>
            <Image
              src={currentImg}
              alt={`${p.type} in ${p.cmp}`}
              fill
              sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 400px"
              loading="lazy"
              style={{ objectFit: 'cover' }}
            />
          </Link>
          <div className="badges">
            {imgCuratedBadge}
            <span className="tag" style={{ background: '#0A1628', backdropFilter: 'blur(8px)', border: '1px solid rgba(201,168,76,0.3)', color: '#C9A84C' }}>
              {p.code}
            </span>
            {isDirectOwner && (
              <span className="tag" style={{ background: 'rgba(10, 22, 40, 0.9)', color: '#C9A84C', border: '1px solid #C9A84C' }}>
                <ShieldCheck style={{ width: 11, height: 11, display: 'inline' }} /> Direct Owner
              </span>
            )}
            <span className={`tag ${p.mode === 'rent' ? 'rent' : 'sale'}`}>
              {p.mode === 'rent' ? t('modeRent') : t('modeSale')}
            </span>
          </div>
          <div className="price-float font-mono" style={{ background: 'rgba(10, 22, 40, 0.94)', border: '1px solid rgba(201, 168, 76, 0.4)' }}>
            {formattedEgpPrice}
          </div>
          <div className="ai-score">AI {fmtAi(p.ai)}</div>
        </div>

        <div className="body" style={{ padding: '20px' }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.14em', color: '#C9A84C', fontWeight: 700, marginBottom: 6 }}>
            {[p.cmp, p.zone].filter(Boolean).join(' · ')}
          </div>
          <h3 style={{ fontSize: 18, lineHeight: 1.35, marginBottom: 12 }}>
            <Link href={href}>{p.type || 'Property'} at {p.cmp || '—'}</Link>
          </h3>

          <div className="specs-editorial">
            <span>{p.beds > 0 ? p.beds : '—'} {t('beds')}</span>
            <span>·</span>
            <span>{p.bath > 0 ? p.bath : '—'} {t('baths')}</span>
            <span>·</span>
            <span>{p.area > 0 ? p.area : '—'} m²</span>
            <span>·</span>
            <span className="spec-sqm" style={{ color: '#C9A84C' }}>{sqmPriceFormatted} {isAr ? 'ج/م²' : 'EGP/m²'}</span>
            {finishing && (
              <>
                <span>·</span>
                <span className="text-[11px] text-[#C9A84C] font-semibold">{finishing}</span>
              </>
            )}
          </div>
          {renderEcoTags(3)}
        </div>

        <div className="foot" style={{ background: 'transparent', padding: '12px 20px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="agent">
            <span className="av">{initials}</span>
            <small><b>{p.agent}</b>{dateLine}</small>
          </div>
          <div className="foot-icons flex items-center gap-2">
            <a
              href={waInquiry}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="pcard-btn-whatsapp"
              style={{ padding: '4px 8px', fontSize: 11 }}
            >
              <Phone style={{ width: 12, height: 12 }} />
              <span>WhatsApp</span>
            </a>
            {onLocate && (
              <button
                type="button"
                onClick={() => onLocate(p.cmp)}
                aria-label={isAr ? 'عرض على الخريطة' : 'Locate on Map'}
                title={isAr ? 'عرض على الخريطة' : 'Locate on Masterplan Map'}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#C9A84C', display: 'inline-flex', alignItems: 'center', padding: 2 }}
              >
                <MapPin className="i" style={{ width: 16, height: 16 }} />
              </button>
            )}
            <Link href={href} aria-label="Open listing" style={{ color: '#C9A84C', display: 'inline-flex', alignItems: 'center', padding: 2 }}>
              <ExternalLink style={{ width: 16, height: 16 }} />
            </Link>
          </div>
        </div>
      </article>
    );
  }

  /* ─────────────────────────────────────────────────────────────────
   * 4. SIGNATURE LUXURY SHOWCASE CARD (DEFAULT)
   * ───────────────────────────────────────────────────────────────── */
  return (
    <article className={`pcard luxury-inst-card rv d${(i % 3) + 1} ${className}`} data-type={p.type} data-mode={p.mode}>
      <div className="photo relative group">
        <Link href={href}>
          <Image
            src={currentImg}
            alt={`${p.type} in ${p.cmp}`}
            fill
            sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 400px"
            loading="lazy"
            style={{ objectFit: 'cover' }}
          />
        </Link>

        {/* Multi-Image Carousel Controls */}
        {imageList.length > 1 && (
          <div className="absolute inset-x-2 top-1/2 -translate-y-1/2 flex justify-between pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={handlePrevImg}
              className="w-7 h-7 rounded-full bg-[#0A1628]/80 text-[#C9A84C] border border-[#C9A84C]/40 flex items-center justify-center pointer-events-auto shadow-lg hover:scale-105 active:scale-95 transition-transform"
              aria-label="Previous photo"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleNextImg}
              className="w-7 h-7 rounded-full bg-[#0A1628]/80 text-[#C9A84C] border border-[#C9A84C]/40 flex items-center justify-center pointer-events-auto shadow-lg hover:scale-105 active:scale-95 transition-transform"
              aria-label="Next photo"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Carousel Dots */}
        {imageList.length > 1 && (
          <div className="absolute bottom-2 inset-x-0 flex justify-center gap-1.5 pointer-events-none">
            {imageList.map((_, idx) => (
              <span
                key={idx}
                className={`w-1.5 h-1.5 rounded-full transition-all ${
                  idx === activeImgIndex ? 'bg-[#C9A84C] w-3' : 'bg-white/50'
                }`}
              />
            ))}
          </div>
        )}

        {/* Verified Badges */}
        <div className="badges flex flex-wrap gap-1">
          {imgCuratedBadge}
          {isDirectOwner && (
            <span className="tag" style={{ background: '#0A1628', color: '#C9A84C', border: '1px solid #C9A84C', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <ShieldCheck style={{ width: 11, height: 11 }} />
              <span>{isAr ? 'مالك مباشر' : 'Direct Owner'}</span>
            </span>
          )}
          {p.tag && <span className="tag featured">{p.tag}</span>}
          <span className={`tag ${p.mode === 'rent' ? 'rent' : 'sale'}`}>
            {p.mode === 'rent' ? t('modeRent') : t('modeSale')}
          </span>
        </div>

        <GsapMagnetic strength={0.3} className="heart-mag">
          <div
            className={`heart${liked ? ' on' : ''}`}
            onClick={() => setLiked((v) => !v)}
            role="button"
            tabIndex={0}
            aria-label="Save"
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setLiked((v) => !v); }}
          >
            <Heart className="i" style={{ width: 18, height: 18 }} />
          </div>
        </GsapMagnetic>

        {/* Price (EGP with commas) */}
        <div className="price-float font-mono font-bold" style={{ background: 'rgba(10, 22, 40, 0.94)', border: '1px solid rgba(201, 168, 76, 0.4)', color: '#C9A84C' }}>
          {formattedEgpPrice}
        </div>
        <div
          className="ai-score"
          title={`Sierra Intelligence Score: ${fmtAi(p.ai)}/10${estYield ? `\n• Est. Net Yield: ${estYield}%` : ''}`}
          style={{ cursor: 'help' }}
        >
          AI {fmtAi(p.ai)}
        </div>
      </div>

      <div className="body">
        <div className="ptype flex items-center justify-between">
          <span>{p.code} · {p.type || '—'}</span>
          {availability && (
            <span className="text-[10.5px] font-semibold text-[#10B981] flex items-center gap-1">
              <CheckCircle2 style={{ width: 11, height: 11 }} />
              {availability}
            </span>
          )}
        </div>

        <h3><Link href={href}>{p.type || (isAr ? 'وحدة عقارية' : 'Property')} in {p.cmp || '—'}</Link></h3>

        {onLocate ? (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onLocate(p.cmp);
            }}
            className="addr"
            style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'inherit', font: 'inherit', color: 'inherit', display: 'flex', alignItems: 'center', gap: 4 }}
            title={isAr ? `تحديد ${p.cmp} على الخريطة` : `Locate ${p.cmp} on Masterplan Map`}
          >
            <MapPin className="i" style={{ color: '#C9A84C', flexShrink: 0 }} /> <span>{[p.cmp, p.zone].filter(Boolean).join(', ')}</span>
          </button>
        ) : (
          <div className="addr"><MapPin className="i" style={{ color: '#C9A84C' }} /> {[p.cmp, p.zone].filter(Boolean).join(', ')}</div>
        )}

        {/* Upfront Essential Metrics */}
        <div className="specs">
          <div><BedDouble className="i" /><b>{p.beds > 0 ? p.beds : '—'}</b><span>{t('beds')}</span></div>
          <div><Bath className="i" /><b>{p.bath > 0 ? p.bath : '—'}</b><span>{t('baths')}</span></div>
          <div><Scaling className="i" /><b>{p.area > 0 ? p.area : '—'}</b><span>m²</span></div>
          <div
            className="spec-sqm"
            title={isAr ? 'سعر المتر المربع التقديري' : 'Estimated Price per Square Meter'}
            style={{ color: '#C9A84C', fontWeight: 600 }}
          >
            <b>{sqmPriceFormatted}</b>
            <span>{isAr ? 'ج/م²' : 'EGP/m²'}</span>
          </div>
        </div>

        {/* Finishing Tag & Instant VIP Action */}
        <div className="mt-2.5 pt-2 border-t border-black/5 dark:border-white/5 flex items-center justify-between text-[11px]">
          <span className="text-slate-400 flex items-center gap-1">
            <Paintbrush className="w-3 h-3 text-[#C9A84C]" />
            <span>{finishing || (isAr ? 'التشطيب غير محدد' : 'Finishing TBD')}</span>
          </span>
          <button
            type="button"
            onClick={handleShortlistTrigger}
            className="text-[#C9A84C] hover:underline font-semibold flex items-center gap-1 cursor-pointer bg-transparent border-0 p-0"
          >
            <span>+ VIP Tour</span>
          </button>
        </div>

        {renderEcoTags(3)}
      </div>

      <div className="foot flex items-center justify-between">
        <div className="agent">
          <span className="av">{initials}</span>
          <small><b>{p.agent}</b>{dateLine}</small>
        </div>
        <div className="foot-icons flex items-center gap-2">
          {/* Instant WhatsApp Inquiry */}
          <a
            href={waInquiry}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="pcard-btn-whatsapp group"
            style={{
              background: '#25D366',
              color: '#FFFFFF',
              borderColor: '#25D366',
              padding: '6px 11px',
              fontSize: 11,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              borderRadius: 8,
              textDecoration: 'none',
            }}
            title={isAr ? 'استفسار فوري عبر واتساب' : 'Instant WhatsApp Inquiry'}
          >
            <Phone style={{ width: 12, height: 12 }} className="transition-transform duration-300 group-hover:scale-110" />
            <span>WhatsApp</span>
          </a>

          {onLocate && (
            <button
              type="button"
              onClick={() => onLocate(p.cmp)}
              aria-label={isAr ? 'عرض على الخريطة' : 'Locate on Map'}
              title={isAr ? 'عرض على الخريطة' : 'Locate on Masterplan Map'}
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#C9A84C', display: 'inline-flex', alignItems: 'center', padding: 2 }}
            >
              <MapPin className="i" style={{ width: 16, height: 16 }} />
            </button>
          )}
          <Link href={href} aria-label="Open listing" style={{ color: '#C9A84C', display: 'inline-flex', alignItems: 'center', padding: 2 }}>
            <ExternalLink style={{ width: 16, height: 16 }} />
          </Link>
        </div>
      </div>
    </article>
  );
}
