/**
 * Tests: POST /api/cron/workflow-outcome.
 *
 * Why (2026-12-22). Nine scheduled GitHub workflows wrote nothing to
 * automation_runs, so a failing one (inventory-sync on 12-21) was invisible
 * outside GitHub. This endpoint is how they report. What must hold: a valid
 * report lands as one row with trigger_source github-actions, a failure also
 * opens a DLQ entry, and a malformed report is refused rather than written as a
 * green.
 */
import { NextRequest } from 'next/server';

const recordAutomationRun = jest.fn();
const recordAutomationFailure = jest.fn();
const resolveAutomationFailures = jest.fn();

jest.mock('@/lib/server/automation-run', () => ({
  recordAutomationRun: (...args: unknown[]) => recordAutomationRun(...args),
  recordAutomationFailure: (...args: unknown[]) => recordAutomationFailure(...args),
  resolveAutomationFailures: (...args: unknown[]) => resolveAutomationFailures(...args),
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { POST } from '../app/(en)/api/cron/workflow-outcome/route';

function makeRequest(body: unknown, secret = 'test-cron-secret'): NextRequest {
  return new NextRequest('https://sierra-estates.net/api/cron/workflow-outcome', {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  recordAutomationRun.mockReset().mockResolvedValue(undefined);
  recordAutomationFailure.mockReset().mockResolvedValue(undefined);
  resolveAutomationFailures.mockReset().mockResolvedValue(undefined);
  process.env.CRON_SECRET = 'test-cron-secret';
});

describe('POST /api/cron/workflow-outcome', () => {
  it('records a successful scheduled workflow as one github-actions row', async () => {
    const res = await POST(makeRequest({ job: 'inventory-sync', status: 'success' }));

    expect(res.status).toBe(200);
    expect(recordAutomationRun).toHaveBeenCalledWith(
      expect.objectContaining({ job: 'inventory-sync', status: 'success', triggerSource: 'github-actions' }),
    );
    expect(recordAutomationFailure).not.toHaveBeenCalled();
    // The success run's URL is the evidence the closed queue row carries, so a
    // report with no URL closes it with null rather than leaving it unexplained.
    expect(resolveAutomationFailures).toHaveBeenCalledWith('inventory-sync', null);
  });

  it('records a failure and opens a DLQ entry', async () => {
    const res = await POST(
      makeRequest({ job: 'inventory-sync', status: 'failed', error: 'sync step exited 1', runUrl: 'https://x/run/1' }),
    );

    expect(res.status).toBe(200);
    expect(recordAutomationRun).toHaveBeenCalledWith(
      expect.objectContaining({ job: 'inventory-sync', status: 'failed', error: 'sync step exited 1' }),
    );
    expect(recordAutomationFailure).toHaveBeenCalledWith('inventory-sync', 'sync step exited 1', expect.anything());
    expect(resolveAutomationFailures).not.toHaveBeenCalled();
  });

  it('refuses a report with no job or no usable status', async () => {
    const res = await POST(makeRequest({ status: 'success' }));

    expect(res.status).toBe(400);
    expect(recordAutomationRun).not.toHaveBeenCalled();
  });

  it('refuses a job name that is not a slug', async () => {
    const res = await POST(makeRequest({ job: 'inventory sync; drop table', status: 'success' }));

    expect(res.status).toBe(400);
    expect(recordAutomationRun).not.toHaveBeenCalled();
  });

  it('refuses a caller without the cron secret', async () => {
    const res = await POST(makeRequest({ job: 'stack-health', status: 'success' }, 'wrong-secret'));

    expect(res.status).not.toBe(200);
    expect(recordAutomationRun).not.toHaveBeenCalled();
  });
});
