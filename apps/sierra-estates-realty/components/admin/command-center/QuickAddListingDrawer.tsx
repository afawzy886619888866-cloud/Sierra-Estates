'use client';

import React, { useState } from 'react';
import { Plus, X, CheckCircle2 } from 'lucide-react';

export default function QuickAddListingDrawer({ onCreated }: { onCreated?: () => void }) {
  const [open, setOpen] = useState(false);
  const [compound, setCompound] = useState('Mivida');
  const [type, setType] = useState('Apartment');
  const [mode, setMode] = useState<'sale' | 'rent'>('sale');
  const [area, setArea] = useState('190');
  const [beds, setBeds] = useState('3');
  const [price, setPrice] = useState('14500000');
  const [saving, setSaving] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setDoneMsg(null);
    try {
      const res = await fetch('/api/admin/listings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          compound,
          propertyType: type,
          mode,
          area: Number(area) || 0,
          beds: Number(beds) || 0,
          price: Number(price) || 0,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setDoneMsg(`Created ${data.listing?.code || 'unit'}`);
        onCreated?.();
        setTimeout(() => {
          setOpen(false);
          setDoneMsg(null);
        }, 700);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'linear-gradient(135deg, #d4af37, #e9c176)',
          color: '#060a12',
          fontWeight: 800,
          borderRadius: 10,
          padding: '8px 14px',
          border: 'none',
          cursor: 'pointer',
        }}
      >
        <Plus className="w-4 h-4" />
        <span>Quick Add Unit</span>
      </button>

      {open && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'rgba(2, 6, 23, 0.72)',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(420px, 100vw)',
              height: '100%',
              background: '#09111e',
              borderInlineStart: '1px solid rgba(212,175,55,0.3)',
              padding: 22,
              color: '#f8fafc',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Quick Add Inventory Unit</h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {doneMsg && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#34d399', fontSize: 13 }}>
                <CheckCircle2 className="w-4 h-4" />
                <span>{doneMsg}</span>
              </div>
            )}

            <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                value={compound}
                onChange={(e) => setCompound(e.target.value)}
                placeholder="Compound"
                required
                style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
              />
              <input
                value={type}
                onChange={(e) => setType(e.target.value)}
                placeholder="Property Type"
                required
                style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
              />
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'sale' | 'rent')}
                style={{ padding: 10, borderRadius: 10, background: '#0b1424', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
              >
                <option value="sale">Sale</option>
                <option value="rent">Rent</option>
              </select>
              <input
                type="number"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="Area (m²)"
                style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
              />
              <input
                type="number"
                value={beds}
                onChange={(e) => setBeds(e.target.value)}
                placeholder="Bedrooms"
                style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
              />
              <input
                type="number"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Asking Price (EGP)"
                style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
              />
              <button
                type="submit"
                disabled={saving}
                style={{
                  padding: '11px 16px',
                  borderRadius: 10,
                  background: '#d4af37',
                  color: '#060a12',
                  border: 'none',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {saving ? 'Saving…' : 'Create & Publish'}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
