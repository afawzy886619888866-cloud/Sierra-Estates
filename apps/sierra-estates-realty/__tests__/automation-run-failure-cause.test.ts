/**
 * Tests: the sentence a failure row is allowed to carry.
 *
 * Why (2026-12-22). production-smoke failed on every main push and its ledger row
 * read "workflow concluded failure" — shaped like a cause, naming none. The queue
 * row it opened was drafted against that, and the draft did not say "I do not
 * know": it invented a Pollinations API key, a string from the same repository,
 * and the invented cause was repeated back as fact. A blank cause is an invitation.
 *
 * What must hold: a cause that says something passes through untouched, and a
 * cause that says nothing becomes the one sentence that admits it.
 */
const mockListRecords = jest.fn();
const mockInsertRecord = jest.fn();
const mockUpdateRecord = jest.fn();
const mockPutFailureOnQueue = jest.fn();
const mockCountIdenticalFailure = jest.fn();

jest.mock('@sierra-estates/db', () => ({
    listRecords: (...a: unknown[]) => mockListRecords(...a),
    insertRecord: (...a: unknown[]) => mockInsertRecord(...a),
    updateRecord: (...a: unknown[]) => mockUpdateRecord(...a),
    getRecord: jest.fn(),
}));

jest.mock('@/lib/logger', () => ({
    logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('@/lib/server/work-queue-store', () => ({
    putFailureOnQueue: (...a: unknown[]) => mockPutFailureOnQueue(...a),
    resolveFailureOnQueue: jest.fn(),
    countIdenticalFailure: (...a: unknown[]) => mockCountIdenticalFailure(...a),
}));

import { failureCause, NO_CAUSE, recordAutomationFailure } from '../lib/server/automation-run';

beforeEach(() => {
    mockListRecords.mockReset().mockResolvedValue([]);
    mockInsertRecord.mockReset().mockResolvedValue(undefined);
    mockUpdateRecord.mockReset().mockResolvedValue(undefined);
    mockPutFailureOnQueue.mockReset().mockResolvedValue(undefined);
    mockCountIdenticalFailure.mockReset().mockResolvedValue(false);
});

describe('failureCause', () => {
  it('keeps a cause that names something', () => {
    expect(failureCause('sync step exited 1')).toBe('sync step exited 1');
    expect(failureCause('selection rule broken: served=112 but the pool is 335')).toBe(
      'selection rule broken: served=112 but the pool is 335',
    );
  });

  it('names the absence when there is no cause at all', () => {
    expect(failureCause('')).toBe(NO_CAUSE);
    expect(failureCause('   ')).toBe(NO_CAUSE);
    expect(failureCause(undefined)).toBe(NO_CAUSE);
    expect(failureCause(null)).toBe(NO_CAUSE);
  });

  it('refuses the sentences that are shaped like a cause and name none', () => {
    for (const phrase of [
      'workflow concluded failure',
      'Workflow concluded failed',
      'the workflow reported a failure',
      'the job reported a failure',
      'failure',
      'failed',
      'error',
    ]) {
      expect(failureCause(phrase)).toBe(NO_CAUSE);
    }
  });

  it('reads through the runner colours GitHub writes into its log lines', () => {
    // A failure line copied out of a runner log carries ESC[...m around it.
    expect(failureCause('\u001b[31mworkflow concluded failure\u001b[0m')).toBe(NO_CAUSE);
    expect(failureCause('\u001b[31mplaceholder prices: 7 suspicious-sale\u001b[0m')).toBe(
      'placeholder prices: 7 suspicious-sale',
    );
  });

  it('keeps the whole sentence rather than the first status word', () => {
    // "failure" alone is refused, but a sentence that starts with it is a cause.
    expect(failureCause('failure to reach supabase after 3 attempts')).toBe(
      'failure to reach supabase after 3 attempts',
    );
  });

  it('writes the sentence, not the blank, to the dead letter row and the queue', async () => {
    await recordAutomationFailure('production-smoke', '');

    expect(mockInsertRecord).toHaveBeenCalledWith(
      'failed_orchestrations',
      expect.objectContaining({ pipeline: 'cron:production-smoke', lastError: NO_CAUSE }),
    );
    // The queue row and the plan drafted from it read the same sentence, so the
    // drafter has nothing to fill in.
    expect(mockPutFailureOnQueue).toHaveBeenCalledWith('production-smoke', NO_CAUSE, expect.anything());
  });

  it('leaves a real cause exactly as the job wrote it', async () => {
    await recordAutomationFailure('production-smoke', 'placeholder prices: 7 suspicious-sale');

    expect(mockInsertRecord).toHaveBeenCalledWith(
      'failed_orchestrations',
      expect.objectContaining({ lastError: 'placeholder prices: 7 suspicious-sale' }),
    );
    expect(mockPutFailureOnQueue).toHaveBeenCalledWith(
      'production-smoke',
      'placeholder prices: 7 suspicious-sale',
      expect.anything(),
    );
  });

  it('counts an identical repeat instead of drafting the same plan again', async () => {
    mockCountIdenticalFailure.mockResolvedValue(true);

    await recordAutomationFailure('production-smoke', 'placeholder prices: 7 suspicious-sale');

    // The DLQ row still took the attempt - the failure is never hidden - but no new
    // plan is drafted and the open row keeps its own reason.
    expect(mockInsertRecord).toHaveBeenCalledWith(
      'failed_orchestrations',
      expect.objectContaining({ pipeline: 'cron:production-smoke' }),
    );
    expect(mockCountIdenticalFailure).toHaveBeenCalledWith('production-smoke', 'placeholder prices: 7 suspicious-sale');
    expect(mockPutFailureOnQueue).not.toHaveBeenCalled();
  });

  it('reopens on a changed cause', async () => {
    mockCountIdenticalFailure.mockResolvedValue(false);

    await recordAutomationFailure('production-smoke', 'selection rule broken: served=112');

    expect(mockPutFailureOnQueue).toHaveBeenCalledWith(
      'production-smoke',
      'selection rule broken: served=112',
      expect.anything(),
    );
  });
});
