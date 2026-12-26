'use client';

/**
 * THE SHEET ROW, AND THE PHOTO REQUEST ON IT (owner rule, 2026-12-26).
 *
 * "Units without a photo are read like the Excel sheet, and when a client is
 *  interested in the details we get a photo." (owner, chat 259278163)
 *
 * So a unit with no photo is not hidden and not greyed out: it is a normal row
 * a person can scan and compare — code, compound, type, beds, area, price,
 * status — in the same list as the cards, with one action on it.
 *
 * THE ACTION IS TWO EXISTING ENDPOINTS, NO NEW ONE:
 *  · POST /api/leads — the client's request as a lead, the same path the home
 *    form and the compound sheet use, so it lands in the admin like any other
 *    client request and the office is alerted.
 *  · POST /api/inventory/request-photos — the unit's owner/broker is asked for
 *    photos on WhatsApp, with the route's own rate limit and 24h cooldown.
 * The first is the client's side of the ask, the second is ours. Either one
 * failing is reported honestly instead of being drawn as success.
 */

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Camera, Check, X } from 'lucide-react';
import { effectiveDealMode } from '@/lib/inventory/properties-contract';
import type { InventoryUnit } from '@/lib/inventory/types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHONE_RE = /^[+\d][\d\s\-().]{6,}$/;

function reference(unit: InventoryUnit): string {
  const code = (unit.code || '').trim();
  if (code && !UUID_RE.test(code)) return code;
  return '';
}

function priceText(unit: InventoryUnit, isAr: boolean): string {
  if (!unit.price || unit.price <= 0) return isAr ? 'السعر عند الطلب' : 'Price on request';
  const value = unit.price.toLocaleString(isAr ? 'ar-EG' : 'en-US');
  const currency = unit.priceCurrency || 'EGP';
  return effectiveDealMode(unit) === 'rent'
    ? `${value} ${currency} / ${isAr ? 'شهر' : 'mo'}`
    : `${value} ${currency}`;
}

function compoundText(unit: InventoryUnit, isAr: boolean): string {
  return unit.compound || unit.location || (isAr ? 'كمبوند غير مسجل' : 'Compound not recorded');
}

export function SheetRow({
  unit,
  isAr,
  requested,
  onRequest,
}: {
  unit: InventoryUnit;
  isAr: boolean;
  requested: boolean;
  onRequest: (unit: InventoryUnit) => void;
}) {
  const code = reference(unit);
  return (
    <article className="au-row" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="au-row-cells">
        <span className="au-row-code" data-label={isAr ? 'الكود' : 'Code'}>
          {code || (isAr ? 'بدون كود' : 'No code')}
        </span>
        <span className="au-row-compound" data-label={isAr ? 'الكمبوند' : 'Compound'}>
          {compoundText(unit, isAr)}
        </span>
        <span className="au-row-type" data-label={isAr ? 'النوع' : 'Type'}>
          {unit.propertyType || '—'}
        </span>
        <span className="au-row-beds" data-label={isAr ? 'غرف' : 'Beds'}>
          {unit.beds
            ? `${unit.beds.toLocaleString(isAr ? 'ar-EG' : 'en-US')} ${isAr ? 'غرف' : 'beds'}`
            : '—'}
        </span>
        <span className="au-row-area" data-label={isAr ? 'مساحة' : 'Area'}>
          {unit.area ? `${unit.area.toLocaleString(isAr ? 'ar-EG' : 'en-US')} m²` : '—'}
        </span>
        <span className="au-row-price" data-label={isAr ? 'السعر' : 'Price'}>
          {priceText(unit, isAr)}
        </span>
        <span className="au-row-status" data-label={isAr ? 'الحالة' : 'Status'}>
          {isAr ? 'بدون صور' : 'No photos yet'}
        </span>
      </div>
      {requested ? (
        <span className="au-row-done" role="status">
          <Check aria-hidden style={{ width: 14, height: 14 }} />
          {isAr ? 'تم طلب الصور' : 'Photos requested'}
        </span>
      ) : (
        <button
          type="button"
          className="au-row-request"
          onClick={() => onRequest(unit)}
          aria-label={isAr ? `اطلب صور الوحدة ${code || ''}` : `Request photos for unit ${code || ''}`}
        >
          <Camera aria-hidden style={{ width: 14, height: 14 }} />
          {isAr ? 'اطلب صورة الوحدة' : 'Request the photo'}
        </button>
      )}
    </article>
  );
}

type SendState = 'idle' | 'sending' | 'sent' | 'failed';

export function PhotoRequestDialog({
  unit,
  isAr,
  onClose,
  onSent,
}: {
  unit: InventoryUnit;
  isAr: boolean;
  onClose: () => void;
  onSent: (unitId: string) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('+20 ');
  const [note, setNote] = useState('');
  const [state, setState] = useState<SendState>('idle');
  const [problem, setProblem] = useState('');
  const [alreadyAsked, setAlreadyAsked] = useState(false);
  /** The client's own way back to the answer, once the request exists. */
  const [followPath, setFollowPath] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const code = reference(unit);
  const compound = compoundText(unit, isAr);

  useEffect(() => {
    nameRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanPhone = phone.trim();
    if (!name.trim()) {
      setProblem(isAr ? 'محتاجين الاسم.' : 'We need a name.');
      setState('failed');
      return;
    }
    if (!PHONE_RE.test(cleanPhone)) {
      setProblem(isAr ? 'رقم الموبايل مش مظبوط — اكتبه بكود الدولة.' : 'That phone number does not look right — include the country code.');
      setState('failed');
      return;
    }

    setState('sending');
    setProblem('');

    const message = [
      `Photo request for unit ${code || unit.id}${compound ? ` in ${compound}` : ''}.`,
      note.trim() ? `Client note: ${note.trim()}` : null,
    ]
      .filter(Boolean)
      .join(' ');

    // The client's request as a lead (admin + office alert) and the owner's
    // photo ask are two different jobs; both are started together so a slow
    // WhatsApp queue cannot hold the visitor on a spinner.
    const [lead, photo] = await Promise.allSettled([
      fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: cleanPhone,
          intent: effectiveDealMode(unit) === 'rent' ? 'rent' : 'buy',
          type: (unit.propertyType || 'Unit').slice(0, 120),
          zone: compound.slice(0, 120),
          budget: unit.price > 0 ? String(unit.price) : undefined,
          source: 'properties_sheet_photo_request',
          message: message.slice(0, 2000),
        }),
      }),
      fetch('/api/inventory/request-photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unitCode: code || unit.id,
          compound,
          unitId: unit.id,
          // The client's own details, so the request carries who is waiting for
          // the answer and not just which unit was asked about.
          requesterName: name.trim(),
          requesterPhone: cleanPhone,
        }),
      }),
    ]);

    const leadOk = lead.status === 'fulfilled' && lead.value.ok;
    let askedOwner = false;
    if (photo.status === 'fulfilled' && photo.value.ok) {
      const body = (await photo.value.json().catch(() => null)) as
        | { alreadyRequested?: boolean; statusPath?: string }
        | null;
      askedOwner = true;
      if (body?.alreadyRequested) setAlreadyAsked(true);
      if (body?.statusPath) setFollowPath(body.statusPath);
    }

    if (leadOk || askedOwner) {
      setState('sent');
      onSent(unit.id);
      return;
    }
    setProblem(
      isAr
        ? 'مقدرناش نسجل الطلب دلوقتي. جرّب تاني، أو ابعتلنا على واتساب.'
        : 'We could not record the request just now. Try again, or message us on WhatsApp.',
    );
    setState('failed');
  };

  return (
    <div className="au-modal" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="au-modal-card" role="dialog" aria-modal="true" aria-labelledby="au-request-title" dir={isAr ? 'rtl' : 'ltr'}>
        <button type="button" className="au-modal-close" onClick={onClose} aria-label={isAr ? 'إغلاق' : 'Close'}>
          <X aria-hidden style={{ width: 18, height: 18 }} />
        </button>

        {state === 'sent' ? (
          <div className="au-modal-done" role="status">
            <p className="au-modal-eyebrow">{isAr ? 'تم استلام طلبك' : 'Request received'}</p>
            <h2 id="au-request-title">
              {isAr ? `صور الوحدة ${code || ''}` : `Photos for unit ${code || ''}`}
            </h2>
            <p>
              {isAr
                ? `سجلنا طلبك على ${compound}. بنطلب الصور من المالك وبنبعتلك أول ما توصل على ${phone.trim()}.`
                : `We recorded your request for ${compound}. We are asking the owner for the photos and will send them to ${phone.trim()} as soon as they arrive.`}
            </p>
            {alreadyAsked ? (
              <p className="au-modal-note">
                {isAr
                  ? 'الصور مطلوبة بالفعل لهذه الوحدة وهي قيد المتابعة مع المالك.'
                  : 'Photos were already requested for this unit and are being followed up with the owner.'}
              </p>
            ) : null}
            {followPath ? (
              <p style={{ margin: '0 0 12px' }}>
                <Link href={followPath}>
                  {isAr ? 'تابع طلبك في أي وقت ↗' : 'Follow your request any time ↗'}
                </Link>
              </p>
            ) : null}
            <button type="button" className="au-modal-primary" onClick={onClose}>
              {isAr ? 'تمام' : 'Done'}
            </button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <p className="au-modal-eyebrow">{isAr ? 'طلب صور' : 'Photo request'}</p>
            <h2 id="au-request-title">
              {isAr ? `صور الوحدة ${code || ''} في ${compound}` : `Photos for unit ${code || ''} in ${compound}`}
            </h2>
            <p className="au-modal-sub">
              {isAr
                ? 'الوحدة دي مسجلة عندنا بدون صور. سيب بياناتك وبنطلب الصور من المالك وبنكلمك.'
                : 'This unit is on record without photos. Leave your details, we ask the owner for them, and we call you.'}
            </p>
            <label className="au-field">
              <span>{isAr ? 'الاسم' : 'Name'}</span>
              <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoComplete="name" />
            </label>
            <label className="au-field">
              <span>{isAr ? 'الموبايل' : 'Phone'}</span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                dir="ltr"
                inputMode="tel"
                maxLength={20}
                autoComplete="tel"
              />
            </label>
            <label className="au-field">
              <span>{isAr ? 'ملاحظة (اختياري)' : 'Note (optional)'}</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
            </label>
            {state === 'failed' && problem ? (
              <p className="au-modal-error" role="alert">{problem}</p>
            ) : null}
            <button type="submit" className="au-modal-primary" disabled={state === 'sending'}>
              {state === 'sending'
                ? (isAr ? 'بنبعت…' : 'Sending…')
                : (isAr ? 'ابعت طلب الصور' : 'Send the photo request')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
