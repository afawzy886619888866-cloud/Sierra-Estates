const insertRecordMock = jest.fn();
const sendTelegramMessageMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  insertRecord: (...args: unknown[]) => insertRecordMock(...args),
}));

jest.mock('@/lib/telegram', () => ({
  sendTelegramMessage: (...args: unknown[]) => sendTelegramMessageMock(...args),
  // The route escapes user values before interpolating them into the HTML
  // alert, so the mock has to provide the real helper, not drop it.
  escapeTelegramHtml: (value: unknown) =>
    String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
}));

import { POST } from '@/app/(en)/api/leads/route';

describe('POST /api/leads', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    insertRecordMock.mockResolvedValue({ id: 'lead-123' });
    sendTelegramMessageMock.mockResolvedValue({ ok: true });
  });

  test('stores lead and sends telegram message', async () => {
    const payload = {
      name: 'Jane Doe',
      email: 'jane@example.com',
      phone: '+201000000000',
      message: 'Interested in investment options',
      locale: 'en',
    };

    const res = await POST(
      new Request('http://localhost:3000/api/leads', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ success: true, id: 'lead-123', alerted: true });
    expect(insertRecordMock).toHaveBeenCalledTimes(1);
    expect(insertRecordMock.mock.calls[0][0]).toBe('leads');
    // The route maps the form's `name`/`message` onto the table's columns.
    expect(insertRecordMock.mock.calls[0][1]).toMatchObject({
      fullName: 'Jane Doe',
      summaryNotes: 'Interested in investment options',
    });
    expect(sendTelegramMessageMock).toHaveBeenCalledTimes(1);
    expect(sendTelegramMessageMock.mock.calls[0][0]).toContain('Jane Doe');
  });

  test('returns 500 when persistence fails', async () => {
    insertRecordMock.mockRejectedValue(new Error('database failure'));

    const res = await POST(
      new Request('http://localhost:3000/api/leads', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Jane Doe',
          email: 'jane@example.com',
          phone: '+201000000000',
          message: 'Hi',
          locale: 'en',
        }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({ success: false, error: 'Internal Server Error' });
    expect(sendTelegramMessageMock).not.toHaveBeenCalled();
  });

  test('stores the lead but says the alert did not go out, and records it where a person reads it', async () => {
    // The lead is saved either way. What must not happen is a 200 that claims
    // the owner was told when Telegram refused the message.
    sendTelegramMessageMock.mockResolvedValue({ ok: false, error: 'HTTP 403: Forbidden' });

    const res = await POST(
      new Request('http://localhost:3000/api/leads', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Jane Doe',
          email: 'jane@example.com',
          phone: '+201000000000',
          message: 'Hi',
          locale: 'en',
        }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      id: 'lead-123',
      alerted: false,
      alertError: 'HTTP 403: Forbidden',
    });
    // One row for the lead, one row for the failed alert in the admin feed.
    expect(insertRecordMock).toHaveBeenCalledTimes(2);
    expect(insertRecordMock.mock.calls[0][0]).toBe('leads');
    expect(insertRecordMock.mock.calls[1][0]).toBe('activities');
    expect(insertRecordMock.mock.calls[1][1]).toMatchObject({ type: 'lead_alert_failed' });
  });

  test('treats a sender that returns nothing as a failed alert instead of throwing', async () => {
    // The old void contract, still what an older mock returns: it must not turn
    // a saved lead into a 500.
    sendTelegramMessageMock.mockResolvedValue(undefined);

    const res = await POST(
      new Request('http://localhost:3000/api/leads', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Jane Doe',
          email: 'jane@example.com',
          phone: '+201000000000',
          message: 'Hi',
          locale: 'en',
        }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      id: 'lead-123',
      alerted: false,
      alertError: 'no result from the sender',
    });
  });
});
