'use client';

import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface BilingualText {
  en: string;
  ar: string;
}

export interface AccidentalDataLossGuardModalProps {
  isOpen: boolean;
  title: BilingualText | string;
  actionDescription: BilingualText | string;
  impactSummary?: BilingualText | string;
  affectedCount?: number;
  lang?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function AccidentalDataLossGuardModal({
  isOpen,
  title,
  actionDescription,
  impactSummary,
  affectedCount = 0,
  lang = 'en',
  onConfirm,
  onCancel,
}: AccidentalDataLossGuardModalProps) {
  if (!isOpen) return null;
  const isAr = lang === 'ar';
  const pick = (v?: BilingualText | string) =>
    !v ? '' : typeof v === 'string' ? v : isAr ? v.ar : v.en;

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(2, 6, 23, 0.78)',
        backdropFilter: 'blur(8px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 460,
          background: '#0b1424',
          border: '1px solid rgba(239, 68, 68, 0.4)',
          borderRadius: 18,
          padding: 22,
          color: '#f8fafc',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#f87171', fontWeight: 700 }}>
            <AlertTriangle className="w-5 h-5" />
            <span>{pick(title)}</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p style={{ margin: '0 0 10px', fontSize: 13.5, color: '#cbd5e1', lineHeight: 1.55 }}>
          {pick(actionDescription)}
        </p>

        {impactSummary && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: 'rgba(239,68,68,0.1)',
              border: '1px solid rgba(239,68,68,0.25)',
              fontSize: 12.5,
              color: '#fca5a5',
              marginBottom: 14,
            }}
          >
            {pick(impactSummary)} ({affectedCount})
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            onClick={onCancel}
            style={{
              padding: '8px 14px',
              borderRadius: 10,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.12)',
              color: '#e2e8f0',
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              onCancel();
            }}
            style={{
              padding: '8px 16px',
              borderRadius: 10,
              background: '#ef4444',
              border: 'none',
              color: '#fff',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            {isAr ? 'تأكيد التنفيذ' : 'Confirm Action'}
          </button>
        </div>
      </div>
    </div>
  );
}
