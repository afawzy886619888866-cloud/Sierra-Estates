/**
 * Admin QR panel — what the endpoint's answer means.
 *
 * Why this lives outside the component: the panel's only real job is honesty.
 * On 2026-12-22 the admin QR tab rendered a committed static PNG
 * (`public/whatsapp_qr.png`) under a hard-coded "Live • Waiting for scan"
 * badge while the endpoint behind it answered `503 not_configured`. Ahmed
 * scanned a code that could never pair and had no way to tell. The mapping
 * from an endpoint answer to what the operator sees is therefore pure,
 * exported and tested here, away from the React tree.
 *
 * Contract with `/api/admin/whatsapp/qr?line=<id>` (see
 * app/(en)/api/admin/whatsapp/qr/route.ts):
 *   200 { success: true, reachable: true, status, hasQr, qrDataUrl, phone }
 *   502 { success: false, reachable: false, reason, error }
 *   502 { success: false, reachable: true,  reason: 'gateway_auth_error' }
 */

export type QrStateKind =
  | 'loading'
  | 'qr'
  | 'starting'
  | 'connected'
  | 'station_down'
  | 'key_rejected'
  | 'error';

export interface QrPayload {
  success?: boolean;
  reachable?: boolean;
  status?: string;
  hasQr?: boolean;
  qrDataUrl?: string | null;
  phone?: string | null;
  line?: string;
  error?: string;
  reason?: string;
}

const CONNECTED = new Set(['ready', 'connected', 'authenticated']);
const STARTING = new Set([
  'scan_qr',
  'awaiting_qr',
  'initializing',
  'initialising',
  'authenticating',
  'starting',
  'unknown',
]);

/** Map one endpoint answer to the state the operator sees. */
export function classifyQrResponse(
  payload: QrPayload | null | undefined,
  httpStatus: number,
): QrStateKind {
  if (!payload) return 'error';

  if (payload.reason === 'gateway_auth_error') return 'key_rejected';

  const errorText = String(payload.error || '');
  if (httpStatus === 401 || httpStatus === 403) return 'key_rejected';
  if (/\b(401|403)\b/.test(errorText)) return 'key_rejected';

  // A gateway that answered but has no QR for this line yet is "starting",
  // not "down" — the distinction is what stops the panel crying wolf.
  if (payload.reachable === false) return 'station_down';

  if (payload.qrDataUrl) return 'qr';

  const status = String(payload.status || '').toLowerCase();
  if (CONNECTED.has(status)) return 'connected';

  if (httpStatus >= 500) return payload.reachable === true ? 'error' : 'station_down';
  if (payload.success === false) return 'error';

  if (STARTING.has(status) || payload.hasQr === false) return 'starting';
  return 'starting';
}

/**
 * How long to wait before asking again.
 *
 * A live WhatsApp QR rotates every ~20s, so a shown code is polled fast enough
 * that the operator never scans a dead one. A station that is down is polled
 * slower — every 15s is enough to notice it coming back and it keeps the
 * admin's server from hammering a dead tunnel.
 */
export function pollDelayMs(kind: QrStateKind): number {
  switch (kind) {
    case 'qr':
      return 5000;
    case 'starting':
      return 4000;
    case 'station_down':
      return 15000;
    case 'error':
      return 15000;
    case 'key_rejected':
      return 60000;
    default:
      return 0;
  }
}

/** One-line status label, in the operator's language. */
export function statusLabel(kind: QrStateKind, isArabic: boolean): string {
  const ar: Record<QrStateKind, string> = {
    loading: 'بيتحقق…',
    qr: 'جاهز للمسح',
    starting: 'الخط بيبدأ…',
    connected: 'متصل',
    station_down: 'الاستيشن مش موصول',
    key_rejected: 'مشكلة مفتاح',
    error: 'خطأ',
  };
  const en: Record<QrStateKind, string> = {
    loading: 'Checking…',
    qr: 'Ready to scan',
    starting: 'Line starting…',
    connected: 'Connected',
    station_down: 'Station unreachable',
    key_rejected: 'Key rejected',
    error: 'Error',
  };
  return (isArabic ? ar : en)[kind];
}
