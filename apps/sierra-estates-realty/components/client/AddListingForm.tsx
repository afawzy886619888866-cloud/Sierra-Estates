'use client';

import React, { useState } from 'react';
import { Building2, CheckCircle2, Sparkles } from 'lucide-react';

export interface AddListingFormProps {
  isAdmin?: boolean;
  onSuccess?: (code: string) => void;
}

export default function AddListingForm({ isAdmin = false, onSuccess }: AddListingFormProps) {
  const [form, setForm] = useState({
    compound: 'Mivida',
    propertyType: 'Apartment',
    dealType: 'sale',
    areaSqm: '185',
    bedrooms: '3',
    bathrooms: '2',
    priceEgp: '12500000',
    ownerName: '',
    ownerPhone: '',
    finishing: 'Ultra Super Lux',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; code?: string; message: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setResult(null);
    try {
      const res = await fetch('/api/listings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          compound: form.compound,
          propertyType: form.propertyType,
          dealType: form.dealType,
          mode: form.dealType,
          area: Number(form.areaSqm) || 0,
          beds: Number(form.bedrooms) || 0,
          bath: Number(form.bathrooms) || 0,
          price: Number(form.priceEgp) || 0,
          ownerName: form.ownerName,
          ownerPhone: form.ownerPhone,
          finishing: form.finishing,
          notes: form.notes,
          source: isAdmin ? 'admin_intake' : 'easy_listing_studio',
        }),
      });
      const data = await res.json();
      if (res.ok && (data.success || data.code || data.listing)) {
        const code = data.code || data.listing?.code || 'SE-NEW';
        setResult({
          ok: true,
          code,
          message: `Unit staged and assigned deterministic code ${code}.`,
        });
        onSuccess?.(code);
      } else {
        setResult({ ok: false, message: data.error || 'Could not submit listing.' });
      }
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        background: isAdmin ? 'var(--bg-e, #0f172a)' : '#0d1626',
        border: '1px solid rgba(201,168,76,0.28)',
        borderRadius: 18,
        padding: 24,
        color: '#f8fafc',
        maxWidth: 820,
        margin: '0 auto',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <Building2 className="w-5 h-5 text-[#e9c176]" />
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
            {isAdmin ? 'Admin Inventory Intake Studio' : 'Add Property Listing'}
          </h2>
          <p style={{ margin: 0, fontSize: 12.5, color: '#94a3b8' }}>
            Structured intake with deterministic unit coding and deduplication.
          </p>
        </div>
      </div>

      {result && (
        <div
          style={{
            marginBottom: 16,
            padding: '12px 14px',
            borderRadius: 12,
            background: result.ok ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
            border: `1px solid ${result.ok ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'}`,
            color: result.ok ? '#34d399' : '#fca5a5',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
          }}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{result.message}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
          <span style={{ color: '#cbd5e1' }}>Compound / Area</span>
          <input
            value={form.compound}
            onChange={(e) => setForm({ ...form, compound: e.target.value })}
            required
            style={{ padding: '9px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
          <span style={{ color: '#cbd5e1' }}>Property Type</span>
          <select
            value={form.propertyType}
            onChange={(e) => setForm({ ...form, propertyType: e.target.value })}
            style={{ padding: '9px 12px', borderRadius: 10, background: '#09111e', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
          >
            <option value="Apartment">Apartment</option>
            <option value="Standalone Villa">Standalone Villa</option>
            <option value="Townhouse">Townhouse</option>
            <option value="Twin House">Twin House</option>
            <option value="Penthouse">Penthouse</option>
            <option value="Duplex">Duplex</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
          <span style={{ color: '#cbd5e1' }}>Deal Mode</span>
          <select
            value={form.dealType}
            onChange={(e) => setForm({ ...form, dealType: e.target.value })}
            style={{ padding: '9px 12px', borderRadius: 10, background: '#09111e', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
          >
            <option value="sale">Sale</option>
            <option value="rent">Rent (Monthly)</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
          <span style={{ color: '#cbd5e1' }}>Area (m²)</span>
          <input
            type="number"
            value={form.areaSqm}
            onChange={(e) => setForm({ ...form, areaSqm: e.target.value })}
            style={{ padding: '9px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
          <span style={{ color: '#cbd5e1' }}>Bedrooms</span>
          <input
            type="number"
            value={form.bedrooms}
            onChange={(e) => setForm({ ...form, bedrooms: e.target.value })}
            style={{ padding: '9px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
          <span style={{ color: '#cbd5e1' }}>Asking Price (EGP)</span>
          <input
            type="number"
            value={form.priceEgp}
            onChange={(e) => setForm({ ...form, priceEgp: e.target.value })}
            style={{ padding: '9px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
          <span style={{ color: '#cbd5e1' }}>Owner / Contact Name</span>
          <input
            value={form.ownerName}
            onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
            placeholder="Optional"
            style={{ padding: '9px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
          <span style={{ color: '#cbd5e1' }}>Owner Phone / WhatsApp</span>
          <input
            value={form.ownerPhone}
            onChange={(e) => setForm({ ...form, ownerPhone: e.target.value })}
            placeholder="+20 10..."
            style={{ padding: '9px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
          />
        </label>

        <div style={{ gridColumn: '1 / -1' }}>
          <button
            type="submit"
            disabled={submitting}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '11px 20px',
              borderRadius: 12,
              background: 'linear-gradient(135deg, #c9a84c, #e9c176)',
              color: '#060a12',
              border: 'none',
              fontWeight: 800,
              fontSize: 13.5,
              cursor: 'pointer',
            }}
          >
            <Sparkles className="w-4 h-4" />
            <span>{submitting ? 'Submitting…' : 'Encode & Submit Listing'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
