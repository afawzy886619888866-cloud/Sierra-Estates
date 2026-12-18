'use client';

import type { CSSProperties } from 'react';

/**
 * NOT AVAILABLE — words, not a number.
 *
 * Owner direction 2026-12-18: a number that is not real must not look real.
 * Where the console has no data it says so, in Arabic, and keeps the card or
 * the row visible so an unfinished screen reads as unfinished instead of
 * looking complete. A missing count, a missing price, a failed fetch and a demo
 * row must all be visibly different from a real zero.
 *
 * Use this instead of a fallback literal. Never `value || 123`.
 */
export default function NotAvailable({
  isAr = true,
  note,
  style,
}: {
  isAr?: boolean;
  note?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      title={note || (isAr ? 'الرقم ده مش موجود في الداتا' : 'Not available from the data')}
      style={{
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 'inherit',
        fontWeight: 600,
        color: 'var(--tx-f, var(--iq-dim, #94a3b8))',
        whiteSpace: 'nowrap',
        cursor: 'help',
        ...style,
      }}
    >
      {isAr ? 'غير متاح' : 'not available'}
    </span>
  );
}
