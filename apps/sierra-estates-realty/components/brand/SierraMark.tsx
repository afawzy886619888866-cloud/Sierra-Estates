import React from 'react';
import { BRAND } from './brand-assets';

/**
 * SierraMark — the one way the identity appears inside the console.
 *
 * Server component, no client JavaScript: it is an image and two lines of text,
 * and the console's rail must not wait for hydration to show the logo.
 *
 * Use `withName` in a sidebar, `size` anywhere else. Nothing here decides a
 * colour: the rail inherits the page's text colour, so the same component is
 * the light console and the dark console.
 */
export default function SierraMark({
  lang = 'en',
  size = 34,
  withName = false,
  className,
}: {
  lang?: 'en' | 'ar';
  /** Height in pixels. The mark is 99x128, so width follows at ~0.77 of this. */
  size?: number;
  withName?: boolean;
  className?: string;
}) {
  const ar = lang === 'ar';
  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={BRAND.mark}
      srcSet={`${BRAND.mark} 1x, ${BRAND.mark2x} 2x`}
      alt={BRAND.nameEn}
      width={Math.round(size * 0.77)}
      height={size}
      className="brand-mark"
      style={{ height: size, width: 'auto', display: 'block' }}
    />
  );

  if (!withName) return <span className={`brand-mark-wrap ${className ?? ''}`}>{img}</span>;

  return (
    <span className={`brand-mark-wrap ${className ?? ''}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      {img}
      <span style={{ display: 'grid', gap: 1, lineHeight: 1.15 }}>
        <strong style={{ fontSize: 13, fontWeight: 700 }}>{ar ? BRAND.nameAr : BRAND.nameEn}</strong>
        <span style={{ fontSize: 9, letterSpacing: '0.08em', opacity: 0.62 }}>{ar ? BRAND.consoleAr : BRAND.consoleEn}</span>
      </span>
    </span>
  );
}
