'use client';

/**
 * ASK US TO SOURCE ONE (owner ruling, 2026-12-31).
 *
 * The page used to carry a row per photo-less unit: INV code, compound, beds,
 * price, and a "request the photo" button. That named the unit, which is a
 * listing, and the owner ruled the 8,209 photo-less units are never public.
 *
 * The intent survives without the exposure: one block on the page, one form,
 * and a visitor who cannot find what they want tells us what they are looking
 * for in their own words. Nothing here is pre-filled from a unit - no code, no
 * compound, no price - because there is no unit to name. What arrives is a
 * request, not a listing.
 *
 * One endpoint: POST /api/leads, the same path the home form uses, so it lands
 * in the admin like any other client request and the office is alerted.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

const PHONE_RE = /^[+\d][\d\s\-().]{6,}$/;

type SendState = 'idle' | 'sending' | 'sent' | 'failed';

export default function SourceRequest({ isAr, mode }: { isAr: boolean; mode: 'all' | 'sale' | 'rent' }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('+20 ');
  const [note, setNote] = useState('');
  const [state, setState] = useState<SendState>('idle');
  const [problem, setProblem] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    nameRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanPhone = phone.trim();
    if (!name.trim()) {
      setProblem(isAr ? 'محتاجين الاسم.' : 'We need a name.');
      setState('failed');
      return;
    }
    if (!PHONE_RE.test(cleanPhone)) {
      setProblem(
        isAr
          ? 'رقم الموبايل مش مظبوط — اكتبه بكود الدولة.'
          : 'That phone number does not look right — include the country code.',
      );
      setState('failed');
      return;
    }

    setState('sending');
    setProblem('');

    try {
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: cleanPhone,
          intent: mode === 'rent' ? 'rent' : 'buy',
          message: (note.trim() || 'Asked the site to source a unit.').slice(0, 2000),
          source: 'properties_source_request',
        }),
      });
      if (!response.ok) throw new Error(`lead ${response.status}`);
      setState('sent');
    } catch {
      setState('failed');
      setProblem(
        isAr
          ? 'مقدرناش نبعت الطلب دلوقتي. جرّب تاني أو كلّمنا على واتساب.'
          : 'We could not send the request just now. Try again, or message us on WhatsApp.',
      );
    }
  };

  return (
    <section className="pfx-source" aria-labelledby="pfx-source-title">
      <div>
        <h2 id="pfx-source-title">{isAr ? 'بتدوّر على حاجة مش في القايمة؟' : 'Looking for something not listed?'}</h2>
        <p>
          {isAr
            ? 'قوللنا بتدوّر على إيه بالظبط، وفريقنا يشوف المتاح ويجيبلك التفاصيل والصور.'
            : 'Tell us what you are looking for and the team will check what is available and come back with the details and the photos.'}
        </p>
      </div>
      {state === 'sent' ? (
        <p role="status">
          {isAr
            ? 'وصلنا طلبك. حد من الفريق هيكلمك على الرقم اللي كتبته.'
            : 'Got it. Someone from the team will call you on the number you left.'}
        </p>
      ) : (
        <button type="button" onClick={() => setOpen(true)}>
          <Search aria-hidden style={{ width: 16, height: 16 }} />
          {isAr ? 'اطلب وحدة' : 'Ask us to source one'}
        </button>
      )}

      {open && (
        <div role="dialog" aria-modal="true" aria-labelledby="pfx-source-title">
          <button type="button" aria-label={isAr ? 'إغلاق' : 'Close'} onClick={() => setOpen(false)}>
            <X aria-hidden style={{ width: 18, height: 18 }} />
          </button>
          <form onSubmit={submit}>
            <label>
              {isAr ? 'الاسم' : 'Name'}
              <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
            <label>
              {isAr ? 'الموبايل' : 'Phone'}
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" required />
            </label>
            <label>
              {isAr ? 'بتدوّر على إيه؟' : 'What are you looking for?'}
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                placeholder={
                  isAr ? 'مثال: ٣ غرف في التجمع الخامس، ميزانية ٨ مليون' : 'e.g. 3 bedrooms in Fifth Settlement, budget 8M'
                }
              />
            </label>
            {state === 'failed' && problem && <p role="alert">{problem}</p>}
            <button type="submit" disabled={state === 'sending'}>
              {state === 'sending' ? (isAr ? 'بنبعت…' : 'Sending…') : isAr ? 'ابعت الطلب' : 'Send the request'}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
