'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { pollWhileVisible } from './useVisiblePoll';
import {
  classifyQrResponse,
  statusLabel,
  type QrPayload,
  type QrStateKind,
} from '@/lib/whatsapp/qr-status';

/**
 * SIERRA ESTATES — sidebar WhatsApp tile.
 *
 * This footer used to be a picture: /admin/sierra-whatsapp-qr.png under the alt
 * text "WhatsApp — Sierra Estates concierge". It was not a concierge link.
 * Decoded, the committed PNG carried a device-linking payload
 * (wa.me/settings/linked_devices#2@...), i.e. a WhatsApp Web pairing code from
 * November still on screen in December, beside the phone number, looking like
 * the thing to scan. That is the same failure lib/whatsapp/qr-status.ts records
 * for 2026-12-22: the operator scans a code that cannot pair and has no way to
 * tell.
 *
 * So the tile shows the station's own answer, never a stored image: the live
 * code while a line is pairing, the connected state when it is linked, and the
 * honest reason when the station or its tunnel is down. The concierge number
 * stays beside it, where a contact belongs.
 *
 * Polling follows the console's one rule (useVisiblePoll): nothing is fetched
 * while the tab is hidden, one immediate fetch on return, and ten seconds while
 * it is visible - shorter than the ~20s a WhatsApp code lives, so a code on
 * screen is never far from dead.
 */

const LINE = 'line-1';

const DOT: Record<QrStateKind, string> = {
  loading: '#94a3b8',
  qr: '#10b981',
  starting: '#d97706',
  connected: '#10b981',
  station_down: '#ef4444',
  key_rejected: '#ef4444',
  error: '#ef4444',
};

export default function SidebarWhatsAppQr({ lang = 'ar' }: { lang?: string }) {
  const isArabic = lang !== 'en';
  const [payload, setPayload] = useState<QrPayload | null>(null);
  const [httpStatus, setHttpStatus] = useState(0);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/whatsapp/qr?line=${LINE}&t=${Date.now()}`, {
        cache: 'no-store',
      });
      const body = (await res.json().catch(() => null)) as QrPayload | null;
      if (!alive.current) return;
      setPayload(body);
      setHttpStatus(res.status);
    } catch {
      if (!alive.current) return;
      setPayload({ success: false, reachable: false, error: 'network' });
      setHttpStatus(0);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void load();
    const stop = pollWhileVisible(load, 10_000, 10_000);
    return () => {
      alive.current = false;
      stop();
    };
  }, [load]);

  const kind: QrStateKind = classifyQrResponse(payload, httpStatus);
  const label = statusLabel(kind, isArabic);
  const href = '/admin/whatsapp';

  if (kind === 'qr' && payload?.qrDataUrl) {
    return (
      <Link href={href} className="dg-qr-box" title={label} aria-label={label}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={String(payload.qrDataUrl)}
          alt={isArabic ? 'كود ربط واتساب — مباشر' : 'WhatsApp pairing code — live'}
          width={108}
          height={108}
        />
      </Link>
    );
  }

  return (
    <Link href={href} title={label} aria-label={label} style={{ textDecoration: 'none' }}>
      <span
        style={{
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          width: 108,
          minHeight: 108,
          padding: 7,
          borderRadius: 12,
          border: '1px solid rgba(227, 195, 125, 0.4)',
          background: 'rgba(255, 255, 255, 0.04)',
        }}
      >
        <span
          aria-hidden="true"
          style={{ width: 8, height: 8, borderRadius: 999, background: DOT[kind] }}
        />
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            lineHeight: 1.35,
            textAlign: 'center',
            color: 'var(--dg-tx-m)',
          }}
        >
          {label}
        </span>
      </span>
    </Link>
  );
}
