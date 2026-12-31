'use client';

import React from 'react';

/**
 * The asking price, in the only currency this site can actually stand behind.
 *
 * WHY IT IS ONE CURRENCY (2026-12-31). This used to offer EGP, USD, AED,
 * 21K Gold and a gold sovereign. Every one of those non-EGP figures came from
 * DEFAULT_FX_RATES in packages/agents-core/src/fx-gold-engine.ts - a hardcoded
 * constant (48.65 EGP per dollar, 13.25 per dirham, 3,450 per gram of 21K gold)
 * with no feed behind it anywhere in the repo. /api/fx-gold, which looked like
 * the feed, only echoed the same constant with a fresh timestamp.
 *
 * A price the site cannot source is worse than no price: a buyer reading
 * "2.90 kg (21K Gold)" has been given a valuation nobody verified, and a dollar
 * figure that has not moved since the constant was written is the same fault
 * with a friendlier face. So the selector shows what the row actually says -
 * the listing's own price and currency - and the switcher is gone rather than
 * left as a row of dead buttons.
 *
 * When a live rate exists, the switcher comes back here and takes its numbers
 * from it. Until then this component has nothing to switch.
 */
export function CurrencyGoldSelector({ basePriceEGP, className = '' }: { basePriceEGP: number; className?: string }) {
  return (
    <div className={`inline-flex flex-col gap-1.5 ${className}`}>
      <div className="flex items-center gap-2">
        <span className="font-mono text-lg font-bold text-amber-400 tracking-tight">
          {basePriceEGP.toLocaleString()} EGP
        </span>
      </div>
    </div>
  );
}
