/**
 * Tests: POST /api/cron/job-outcome — the runner's report about a handoff.
 *
 * Why it exists (2026-12-22). research-sweep runs in GitHub Actions, so the
 * dispatcher can only record that it handed the work off. The row used to be
 * written after the response and was sometimes lost: the artifact was rewritten
 * at 03:29:47 and the ledger held no research-sweep row after 02:07. The row is
 * now opened as `handed_off` before the response, and this endpoint closes it
 * from the workflow's own report. What must hold: the named row is the row
 * closed, a bad body is refused, and a row that cannot be closed is a failure
 * rather than a silent 200.
 */
import { NextRequest } from 'next/server';

const closeHandoffRun = jest.fn();

jest.mock('@/lib/server/automation-run', () => ({
  closeHandoffRun: (...args: unknown[]) => closeHandoffRun(...args),
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { POST } from '../app/(en)/api/cron/job-outcome/route';

function makeRequest(body: unknown, secret = 'test-cron-secret'): NextRequest {
  return new NextRequest('https://sierra-estates.net/api/cron/job-outcome', {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  closeHandoffRun.mockReset();
  process.env.CRON_SECRET = 'test-cron-secret';
});

describe('POST /api/cron/job-outcome', () => {
  it('closes the row the runner names, as success', async () => {
    closeHandoffRun.mockResolvedValue(true);

    const res = await POST(makeRequest({ runId: 'run-1', status: 'success' }));

    expect(res.status).toBe(200);
    expect(closeHandoffRun).toHaveBeenCalledWith('run-1', expect.objectContaining({ ok: true }));
  });

  it('closes it as failed when the workflow reports a failure', async () => {
    closeHandoffRun.mockResolvedValue(true);

    const res = await POST(makeRequest({ runId: 'run-2', status: 'failed', error: 'workflow concluded failure' }));

    expect(res.status).toBe(200);
    expect(closeHandoffRun).toHaveBeenCalledWith(
      'run-2',
      expect.objectContaining({ ok: false, error: 'workflow concluded failure' }),
    );
  });

  it('carries the counter the run reported into the row', async () => {
    // 2026-12-25: research-sweep declares `findings` as its counter, so the
    // number rides with the outcome. Without it the row would be a green that
    // names nothing, which is the state R46 exists to keep out of the ledger.
    closeHandoffRun.mockResolvedValue(true);

    const res = await POST(makeRequest({ runId: 'run-findings', status: 'success', findings: 6 }));

    expect(res.status).toBe(200);
    expect(closeHandoffRun).toHaveBeenCalledWith(
      'run-findings',
      expect.objectContaining({ ok: true, summary: { findings: 6 } }),
    );
  });

  it('sends no summary when the run reported no counter', async () => {
    closeHandoffRun.mockResolvedValue(true);

    await POST(makeRequest({ runId: 'run-plain', status: 'success' }));

    const [, outcome] = closeHandoffRun.mock.calls[0] as [string, { summary?: unknown }];
    expect(outcome.summary).toBeUndefined();
  });

  it('refuses a body without a runId or a usable status', async () => {
    const res = await POST(makeRequest({ status: 'success' }));

    expect(res.status).toBe(400);
    expect(closeHandoffRun).not.toHaveBeenCalled();
  });

  it('answers 500 when the row cannot be closed, so the workflow does not report a delivered outcome', async () => {
    closeHandoffRun.mockResolvedValue(false);

    const res = await POST(makeRequest({ runId: 'run-3', status: 'success' }));

    expect(res.status).toBe(500);
  });

  it('refuses a caller without the cron secret', async () => {
    const res = await POST(makeRequest({ runId: 'run-4', status: 'success' }, 'wrong-secret'));

    expect(res.status).not.toBe(200);
    expect(closeHandoffRun).not.toHaveBeenCalled();
  });
});
