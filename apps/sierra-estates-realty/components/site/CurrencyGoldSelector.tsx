'use client';

import React, { useState, useEffect } from 'react';
import { FxGoldValuationEngine, DEFAULT_FX_RATES, MultiCurrencyValuation } from '@sierra-estates/agents-core/src/fx-gold-engine';

/**
 * The currencies a buyer may read this price in.
 *
 * 2026-12-31: 21K Gold and the gold sovereign came off the page. Both divided
 * the price by DEFAULT_FX_RATES.gold21kGramEGP - a hardcoded 3,450 EGP per gram
 * - and presented the result as if it were today's gold price. Nobody verified
 * that number, and a buyer reading "1.62 kg (21K Gold)" is being given a
 * valuation the site cannot stand behind. They return when the rate behind them
 * is live; until then the page shows currencies only.
 *
 * The sovereign's button was also labelled in Arabic on the English page, which
 * is the same defect the type word was: one string hardcoded in one language on
 * a page that is otherwise localised. It went with the mode.
 */
export type SupportedCurrency = 'EGP' | 'USD' | 'AED';

interface CurrencyGoldSelectorProps {
  basePriceEGP: number;
  className?: string;
  onCurrencyChange?: (currency: SupportedCurrency) => void;
}

export function CurrencyGoldSelector({ basePriceEGP, className = '', onCurrencyChange }: CurrencyGoldSelectorProps) {
  const [currency, setCurrency] = useState<SupportedCurrency>('EGP');
  const [valuation, setValuation] = useState<MultiCurrencyValuation>(() =>
    FxGoldValuationEngine.calculateParity(basePriceEGP, DEFAULT_FX_RATES)
  );

  useEffect(() => {
    setValuation(FxGoldValuationEngine.calculateParity(basePriceEGP, DEFAULT_FX_RATES));
  }, [basePriceEGP]);

  const handleSelect = (c: SupportedCurrency) => {
    setCurrency(c);
    onCurrencyChange?.(c);
  };

  const renderDisplay = () => {
    switch (currency) {
      case 'USD':
        return `$${valuation.usdEquivalent.toLocaleString()} USD`;
      case 'AED':
        return `${valuation.aedEquivalent.toLocaleString()} AED`;
      case 'EGP':
      default:
        return `${basePriceEGP.toLocaleString()} EGP`;
    }
  };

  return (
    <div className={`inline-flex flex-col gap-1.5 ${className}`}>
      <div className="flex items-center gap-2">
        <span className="font-mono text-lg font-bold text-amber-400 tracking-tight">
          {renderDisplay()}
        </span>
      </div>
      <div className="flex items-center gap-1 bg-black/40 border border-white/10 rounded-lg p-0.5 backdrop-blur-md">
        {(['EGP', 'USD', 'AED'] as SupportedCurrency[]).map((c) => (
          <button
            key={c}
            onClick={() => handleSelect(c)}
            type="button"
            className={`px-2 py-0.5 rounded text-[10px] font-mono font-medium transition-all ${
              currency === c
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm'
                : 'text-zinc-400 hover:text-white border border-transparent'
            }`}
          >
            {c}
          </button>
        ))}
      </div>
    </div>
  );
}
