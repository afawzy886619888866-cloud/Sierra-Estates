'use client';

import React from 'react';
import { useSite } from '@/lib/site/SiteContext';
import {
  CONDITION_OPTIONS,
  RENT_BUDGET_LADDER,
  SALE_BUDGET_LADDER,
  type SmartFilterValue,
} from '@/lib/site/smart-search';

export interface SmartCompoundOption {
  name: string;
  zone: string;
  popular?: boolean;
}

export default function SmartFilterBar({
  value,
  onChange,
  compounds,
  showPurpose = true,
  showCondition = true,
  compact = false,
  resultCount,
  onReset,
  idPrefix = 'smart',
}: {
  value: SmartFilterValue;
  onChange: (next: SmartFilterValue) => void;
  compounds: SmartCompoundOption[];
  showPurpose?: boolean;
  showCondition?: boolean;
  compact?: boolean;
  resultCount?: number;
  onReset?: () => void;
  idPrefix?: string;
}) {
  const { isAr } = useSite();
  const ladder = value.purpose === 'rent' ? RENT_BUDGET_LADDER : SALE_BUDGET_LADDER;

  const update = (patch: Partial<SmartFilterValue>) => onChange({ ...value, ...patch });

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: compact
          ? 'repeat(auto-fit, minmax(150px, 1fr))'
          : 'repeat(auto-fit, minmax(170px, 1fr))',
        gap: 10,
        marginBottom: 14,
      }}
    >
      {showPurpose && (
        <select
          id={`${idPrefix}-purpose`}
          value={value.purpose}
          onChange={(e) => update({ purpose: e.target.value as 'sale' | 'rent', budget: '' })}
          aria-label={isAr ? 'الغرض' : 'Purpose'}
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            border: '1px solid var(--line)',
            background: 'var(--surface-2)',
            color: 'var(--ink)',
            fontSize: 13,
          }}
        >
          <option value="sale">{isAr ? 'شراء / إعادة بيع' : 'Buy / Resale'}</option>
          <option value="rent">{isAr ? 'إيجار شهري' : 'Monthly Rent'}</option>
        </select>
      )}

      <select
        id={`${idPrefix}-compound`}
        value={value.compound}
        onChange={(e) => update({ compound: e.target.value })}
        aria-label={isAr ? 'الكمبوند' : 'Compound'}
        style={{
          padding: '10px 12px',
          borderRadius: 10,
          border: '1px solid var(--line)',
          background: 'var(--surface-2)',
          color: 'var(--ink)',
          fontSize: 13,
        }}
      >
        <option value="">{isAr ? 'كل الكمبوندات' : 'All Compounds'}</option>
        {compounds.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name} ({c.zone})
          </option>
        ))}
      </select>

      <select
        id={`${idPrefix}-type`}
        value={value.unitType}
        onChange={(e) => update({ unitType: e.target.value })}
        aria-label={isAr ? 'نوع الوحدة' : 'Unit Type'}
        style={{
          padding: '10px 12px',
          borderRadius: 10,
          border: '1px solid var(--line)',
          background: 'var(--surface-2)',
          color: 'var(--ink)',
          fontSize: 13,
        }}
      >
        <option value="">{isAr ? 'كل الأنواع' : 'All Unit Types'}</option>
        {['Apartment', 'Villa', 'Twin House', 'Townhouse', 'Duplex', 'Penthouse', 'Studio'].map((tp) => (
          <option key={tp} value={tp}>
            {tp}
          </option>
        ))}
      </select>

      <select
        id={`${idPrefix}-rooms`}
        value={value.rooms}
        onChange={(e) => update({ rooms: e.target.value })}
        aria-label={isAr ? 'عدد الغرف' : 'Bedrooms'}
        style={{
          padding: '10px 12px',
          borderRadius: 10,
          border: '1px solid var(--line)',
          background: 'var(--surface-2)',
          color: 'var(--ink)',
          fontSize: 13,
        }}
      >
        <option value="">{isAr ? 'أي عدد غرف' : 'Any Bedrooms'}</option>
        {['1', '2', '3', '4', '5'].map((n) => (
          <option key={n} value={n}>
            {n}+ {isAr ? 'غرف' : 'Beds'}
          </option>
        ))}
      </select>

      <select
        id={`${idPrefix}-budget`}
        value={value.budget}
        onChange={(e) => update({ budget: e.target.value })}
        aria-label={isAr ? 'الميزانية' : 'Budget'}
        style={{
          padding: '10px 12px',
          borderRadius: 10,
          border: '1px solid var(--line)',
          background: 'var(--surface-2)',
          color: 'var(--ink)',
          fontSize: 13,
        }}
      >
        <option value="">{isAr ? 'أي ميزانية' : 'Any Budget'}</option>
        {ladder.map((b) => (
          <option key={b.id} value={b.id}>
            {isAr ? b.labelAr : b.labelEn}
          </option>
        ))}
      </select>

      {showCondition && (
        <select
          id={`${idPrefix}-condition`}
          value={value.condition}
          onChange={(e) => update({ condition: e.target.value })}
          aria-label={isAr ? 'التشطيب' : 'Finishing'}
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            border: '1px solid var(--line)',
            background: 'var(--surface-2)',
            color: 'var(--ink)',
            fontSize: 13,
          }}
        >
          {CONDITION_OPTIONS.map((opt) => (
            <option key={opt.id || 'all'} value={opt.id}>
              {isAr ? opt.labelAr : opt.labelEn}
            </option>
          ))}
        </select>
      )}

      {compact && (resultCount !== undefined || onReset) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--muted)' }}>
          {resultCount !== undefined && <span>{resultCount} {isAr ? 'نتيجة' : 'results'}</span>}
          {onReset && (
            <button
              type="button"
              onClick={onReset}
              style={{
                background: 'none',
                border: '1px solid var(--line)',
                borderRadius: 8,
                padding: '6px 10px',
                cursor: 'pointer',
                color: 'var(--ink)',
                fontSize: 12,
              }}
            >
              {isAr ? 'مسح' : 'Clear'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
