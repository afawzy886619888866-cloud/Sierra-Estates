'use client';

import React from 'react';
import Link from 'next/link';
import { BedDouble, Bath, Scaling, MapPin, ShieldCheck, Phone } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';

export type PropertyCardVariant = 'showcase' | 'bento' | 'compact' | 'editorial';

export interface CardListing {
  id: string | number;
  code: string;
  cmp: string;
  zone: string;
  type: string;
  beds: number;
  bath: number;
  area: number;
  price?: number;
  egpM: number;
  usd: number;
  ai: number;
  tag: string | null;
  mode: 'sale' | 'rent' | string;
  agent: string;
  ago?: string;
  img?: string;
  imgCurated?: boolean;
  images?: string[];
  whatsapp?: string;
  segment?: string;
  finishing?: string;
  availability?: string;
  yield?: number;
  tags?: string[];
  isDirectOwner?: boolean;
  ownerType?: 'owner' | 'broker' | string;
}

export default function PropertyCard({
  p,
  variant = 'showcase',
  onLocate,
}: {
  p: CardListing;
  i?: number;
  variant?: PropertyCardVariant;
  onLocate?: (compoundName: string) => void;
}) {
  const { isAr } = useSite();
  const isRent = p.mode === 'rent';
  const rawPrice = p.price || (p.egpM > 0 ? p.egpM * 1_000_000 : 0);
  const priceDisplay =
    rawPrice > 0
      ? `${Math.round(rawPrice).toLocaleString()} EGP${isRent ? (isAr ? '/شهر' : '/mo') : ''}`
      : isAr
        ? 'السعر عند الطلب'
        : 'Price on request';

  const waHref =
    p.whatsapp ||
    `https://wa.me/201092048333?text=${encodeURIComponent(
      `Hello Sierra Estates, inquiry about unit ${p.code} in ${p.cmp}.`
    )}`;

  return (
    <article className={`pcard pcard-${variant}`}>
      {variant !== 'compact' && (
        <div className="photo">
          {p.img && !p.img.includes('placeholder') ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={p.img} alt={`${p.type || 'Unit'} in ${p.cmp}`} loading="lazy" />
          ) : (
            <div
              style={{
                height: '100%',
                display: 'grid',
                placeContent: 'center',
                textAlign: 'center',
                color: 'var(--muted)',
                fontSize: 12,
                padding: 16,
              }}
            >
              <strong style={{ color: 'var(--ink)', marginBottom: 4 }}>{p.cmp || 'New Cairo'}</strong>
              <span>{p.code}</span>
            </div>
          )}
          <div className="badges">
            <span className={`tag ${isRent ? 'rent' : 'sale'}`}>
              {isRent ? (isAr ? 'إيجار' : 'Rent') : isAr ? 'بيع' : 'Sale'}
            </span>
            {p.isDirectOwner && (
              <span className="tag" style={{ background: '#07111e', borderColor: '#c99436', color: '#e9c176' }}>
                <ShieldCheck size={11} />
                <span>{isAr ? 'مالك مباشر' : 'Direct Owner'}</span>
              </span>
            )}
          </div>
        </div>
      )}

      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
          <strong style={{ fontFamily: 'var(--mono)', fontSize: 15, color: 'var(--pri-lt)' }}>
            {priceDisplay}
          </strong>
          <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--muted)' }}>{p.code}</span>
        </div>

        <Link
          href={`/property/${encodeURIComponent(String(p.id || p.code))}`}
          style={{ fontWeight: 700, fontSize: 15.5, textDecoration: 'none', color: 'var(--ink)' }}
        >
          {p.type || (isAr ? 'وحدة عقارية' : 'Residence')} · {p.cmp || p.zone}
        </Link>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--muted)' }}>
          {p.beds > 0 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <BedDouble size={13} /> {p.beds}
            </span>
          )}
          {p.bath > 0 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Bath size={13} /> {p.bath}
            </span>
          )}
          {p.area > 0 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Scaling size={13} /> {p.area} m²
            </span>
          )}
        </div>

        <div
          style={{
            marginTop: 'auto',
            paddingTop: 10,
            borderTop: '1px solid var(--line)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', gap: 6 }}>
            <Link
              href={`/property/${encodeURIComponent(String(p.id || p.code))}`}
              className="btn btn-ghost"
              style={{ padding: '6px 11px', fontSize: 12 }}
            >
              {isAr ? 'التفاصيل' : 'Details'}
            </Link>
            {onLocate && p.cmp && (
              <button
                type="button"
                onClick={() => onLocate(p.cmp)}
                className="btn btn-ghost"
                style={{ padding: '6px 10px', fontSize: 12 }}
                title={isAr ? 'تحديد على الخريطة' : 'Locate on map'}
              >
                <MapPin size={13} />
              </button>
            )}
          </div>
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '6px 11px',
              borderRadius: 9,
              background: '#10b981',
              color: '#fff',
              fontSize: 12,
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            <Phone size={12} />
            <span>{isAr ? 'واتساب' : 'WhatsApp'}</span>
          </a>
        </div>
      </div>
    </article>
  );
}
