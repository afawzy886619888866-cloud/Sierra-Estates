const paymentMock = {
  createReservationCheckout: jest.fn(),
  isReservationsEnabled: jest.fn(),
};

jest.mock('@/lib/services/payment-service', () => ({
  PaymentService: paymentMock,
}));

import { POST } from '@/app/api/reservations/checkout/route';
import { GET } from '@/app/api/reservations/status/route';

const checkoutRequest = (body: unknown) =>
  new Request('http://localhost/api/reservations/checkout', {
    method: 'POST',
    body: JSON.stringify(body),
  });

describe('/api/reservations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('validates required fields and rejects a non-positive amount', async () => {
    const missing = await POST(checkoutRequest({ investorId: 'i-1', amountInEGP: 100 }) as never);
    expect(missing.status).toBe(400);
    expect(paymentMock.createReservationCheckout).not.toHaveBeenCalled();

    const negative = await POST(checkoutRequest({
      unitId: 'unit-1',
      investorId: 'i-1',
      amountInEGP: -100,
    }) as never);
    expect(negative.status).toBe(400);
    expect(paymentMock.createReservationCheckout).not.toHaveBeenCalled();
  });

  it('returns 400 for malformed JSON without invoking payment', async () => {
    const req = new Request('http://localhost/api/reservations/checkout', {
      method: 'POST',
      body: '{bad json',
    });

    const res = await POST(req as never);
    expect(res.status).toBe(400);
    expect(paymentMock.createReservationCheckout).not.toHaveBeenCalled();
  });

  it('fails closed with 403 when reservations are gated', async () => {
    paymentMock.createReservationCheckout.mockResolvedValueOnce({
      enabled: false,
      success: false,
      error: 'Unit reservations are disabled',
    });

    const res = await POST(checkoutRequest({
      unitId: 'unit-1',
      investorId: 'i-1',
      amountInEGP: 50000,
    }) as never);
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body).toMatchObject({
      success: false,
      enabled: false,
      error: 'Unit reservations are disabled',
      legalChecklist: '/docs/RESERVATION_FLOW_LEGAL_CHECKLIST.md',
    });
  });

  it('returns a canonical 201 checkout response when enabled', async () => {
    paymentMock.createReservationCheckout.mockResolvedValueOnce({
      enabled: true,
      success: true,
      sessionId: 'cs_test_123',
      checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_123',
      amountInEGP: 50000,
      expiresAt: '2026-12-20T00:00:00.000Z',
    });

    const res = await POST(checkoutRequest({
      unitId: 'unit-1',
      investorId: 'i-1',
      investorName: 'Test Investor',
      investorEmail: 'investor@example.com',
      amountInEGP: 50000,
    }) as never);
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toEqual({
      success: true,
      enabled: true,
      sessionId: 'cs_test_123',
      checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_123',
      amountInEGP: 50000,
      expiresAt: '2026-12-20T00:00:00.000Z',
    });
  });

  it('returns 500 when checkout creation throws', async () => {
    paymentMock.createReservationCheckout.mockRejectedValueOnce(new Error('Stripe unavailable'));

    const res = await POST(checkoutRequest({
      unitId: 'unit-1',
      investorId: 'i-1',
      amountInEGP: 50000,
    }) as never);
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({ success: false, error: 'Stripe unavailable' });
  });

  it('reports the reservation feature status honestly', async () => {
    paymentMock.isReservationsEnabled.mockReturnValueOnce(false);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      enabled: false,
      message: 'Unit reservations gated pending legal compliance review (ENABLE_UNIT_RESERVATIONS=false)',
    });
  });
});
