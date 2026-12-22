import {
  classifyQrResponse,
  pollDelayMs,
  statusLabel,
  type QrPayload,
} from '@/lib/whatsapp/qr-status';

/**
 * The admin QR panel must never show a code that is not live.
 *
 * These cases are the real answers `/api/admin/whatsapp/qr?line=line-1` gave in
 * production on 2026-12-22 (station unreachable through its tunnel) and the
 * answers it gives when the station is up and pairing.
 */
describe('classifyQrResponse', () => {
  it('reads the live production answer as station unreachable, not "waiting for QR"', () => {
    const payload: QrPayload = {
      success: false,
      reachable: false,
      reason: 'station_unreachable',
      error: 'Gateway unreachable — start the local 8-line worker (port 2785) or its Cloudflare tunnel',
    };
    expect(classifyQrResponse(payload, 502)).toBe('station_down');
  });

  it('separates a station that is up and refusing our key from one that is down', () => {
    expect(
      classifyQrResponse(
        { success: false, reachable: true, reason: 'gateway_auth_error', error: 'Station rejected OPENWA_ADMIN_API_KEY' },
        502,
      ),
    ).toBe('key_rejected');
    // Older payloads without `reason` are recognised from the status code.
    expect(classifyQrResponse({ success: false, reachable: true, error: 'Gateway returned HTTP 401 for line-1' }, 502)).toBe(
      'key_rejected',
    );
  });

  it('shows the QR only when the gateway actually handed one out', () => {
    const payload: QrPayload = {
      success: true,
      reachable: true,
      status: 'scan_qr',
      hasQr: true,
      qrDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    };
    expect(classifyQrResponse(payload, 200)).toBe('qr');
  });

  it('treats a reachable line with no QR yet as starting, not broken', () => {
    expect(
      classifyQrResponse({ success: true, reachable: true, status: 'scan_qr', hasQr: false, qrDataUrl: null }, 200),
    ).toBe('starting');
    expect(
      classifyQrResponse({ success: true, reachable: true, status: 'INITIALIZING', hasQr: false }, 200),
    ).toBe('starting');
  });

  it('reports a paired line as connected with its phone number', () => {
    const payload: QrPayload = { success: true, reachable: true, status: 'ready', hasQr: false, phone: '+201092048333' };
    expect(classifyQrResponse(payload, 200)).toBe('connected');
    expect(classifyQrResponse({ ...payload, status: 'connected' }, 200)).toBe('connected');
  });

  it('never turns a missing or malformed answer into a QR', () => {
    expect(classifyQrResponse(null, 502)).toBe('error');
    expect(classifyQrResponse({ success: false, reachable: true, error: 'Malformed gateway response' }, 502)).toBe('error');
    expect(classifyQrResponse({}, 200)).toBe('starting');
  });
});

describe('pollDelayMs', () => {
  it('polls a shown code fast enough to beat the ~20s rotation', () => {
    expect(pollDelayMs('qr')).toBe(5000);
  });

  it('backs off when the station is down instead of hammering a dead tunnel', () => {
    expect(pollDelayMs('station_down')).toBe(15000);
    expect(pollDelayMs('key_rejected')).toBe(60000);
  });

  it('does not schedule a poll while the first request is in flight', () => {
    expect(pollDelayMs('loading')).toBe(0);
  });
});

describe('statusLabel', () => {
  it('names the unreachable state plainly in both languages', () => {
    expect(statusLabel('station_down', true)).toBe('الاستيشن مش موصول');
    expect(statusLabel('station_down', false)).toBe('Station unreachable');
    expect(statusLabel('qr', true)).toBe('جاهز للمسح');
  });
});
