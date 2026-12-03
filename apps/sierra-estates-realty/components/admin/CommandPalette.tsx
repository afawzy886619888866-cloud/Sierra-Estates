'use client';

import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';

export interface CommandItem {
  id: string;
  title: string;
  category?: string;
  icon?: React.ReactNode;
  badge?: string | number;
  action: () => void;
}

export default function CommandPalette({
  isOpen,
  onClose,
  items,
  lang = 'en',
}: {
  isOpen: boolean;
  onClose: () => void;
  items: CommandItem[];
  lang?: string;
}) {
  const [query, setQuery] = useState('');
  const isAr = lang === 'ar';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 18);
    return items.filter((item) =>
      `${item.title} ${item.category || ''}`.toLowerCase().includes(q),
    );
  }, [items, query]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(2, 6, 23, 0.72)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'start center',
        paddingTop: '10vh',
        paddingInline: 16,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 560,
          background: '#0b1424',
          border: '1px solid rgba(201,168,76,0.35)',
          borderRadius: 16,
          overflow: 'hidden',
          color: '#f8fafc',
          boxShadow: '0 24px 60px rgba(0,0,0,0.6)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 16px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <Search className="w-4 h-4 text-[#e9c176]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isAr ? 'ابحث عن أمر أو شاشة...' : 'Type a command or workspace...'}
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: '#fff',
              fontSize: 13.5,
            }}
          />
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div style={{ maxHeight: 360, overflowY: 'auto', padding: 8 }}>
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                item.action();
                onClose();
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '9px 12px',
                borderRadius: 10,
                background: 'transparent',
                border: 'none',
                color: '#f8fafc',
                fontSize: 13,
                cursor: 'pointer',
                textAlign: isAr ? 'right' : 'left',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span>{item.icon}</span>
                <span>{item.title}</span>
              </span>
              {item.category && (
                <span style={{ fontSize: 11, color: '#94a3b8' }}>{item.category}</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
