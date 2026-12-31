/**
 * Tests: the task-pickup path (2026-12-18).
 *
 * The path that did not exist: an admin task becomes an agent execution,
 * reaches the owner's PC, and comes back with a result the owner can see.
 *
 * Three routes, and what must hold for each:
 *   dispatch  — admin only, refuses a completed task, puts exactly one item in
 *               THE queue (work_queue) carrying the task's content.
 *   claim     — local-agent auth only, claims from the queue with a lease and a
 *               token, and opens the execution row that proves the run.
 *   result    — local-agent auth only, unknown id is a 404, a second report is
 *               idempotent, the execution closes with the output, the task gets
 *               the result appended and is completed on success, and the queue
 *               item closes (done) or goes back (requeued).
 *
 * 2026-12-22: the claim moved off `agent_executions` and onto `work_queue`, so
 * two runners can no longer hold work the queue board cannot see.
 */
import { NextRequest } from 'next/server';

const mockGetRecord = jest.fn();
const mockListRecords = jest.fn();
const mockInsertRecord = jest.fn();
const mockUpdateRecord = jest.fn();
const mockVerifyAdminRequest = jest.fn();
const mockVerifyAgentToken = jest.fn();
const mockRecordActivity = jest.fn();
const mockPutWorkItem = jest.fn();
const mockClaimWork = jest.fn();
const mockCloseWork = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  getRecord: (...a: unknown[]) => mockGetRecord(...a),
  listRecords: (...a: unknown[]) => mockListRecords(...a),
  insertRecord: (...a: unknown[]) => mockInsertRecord(...a),
  updateRecord: (...a: unknown[]) => mockUpdateRecord(...a),
}));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: (...a: unknown[]) => mockVerifyAdminRequest(...a),
}));

jest.mock('@/lib/server/agent-token-store', () => ({
  verifyAgentToken: (...a: unknown[]) => mockVerifyAgentToken(...a),
}));

jest.mock('@/lib/server/activity-journal', () => ({
  recordActivity: (...a: unknown[]) => mockRecordActivity(...a),
}));

jest.mock('@/lib/server/work-queue-store', () => ({
  putWorkItem: (...a: unknown[]) => mockPutWorkItem(...a),
  claimWork: (...a: unknown[]) => mockClaimWork(...a),
  closeWork: (...a: unknown[]) => mockCloseWork(...a),
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { POST as dispatchPOST } from '../app/(en)/api/admin/agent/dispatch/route';
import { POST as claimPOST } from '../app/(en)/api/local/agent/claim/route';
import { POST as resultPOST } from '../app/(en)/api/local/agent/result/route';

const KEY = 'test-heartbeat-key';

function req(path: string, body?: unknown, headers: Record<string, string> = { 'x-heartbeat-key': KEY }) {
  return new NextRequest(`https://sierra-estates.net${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.LOCAL_HEARTBEAT_KEY = KEY;
  mockVerifyAdminRequest.mockResolvedValue({ authenticated: true, method: 'session-cookie' });
  mockVerifyAgentToken.mockResolvedValue(false);
  mockRecordActivity.mockResolvedValue(true);
  mockUpdateRecord.mockResolvedValue(undefined);
  mockInsertRecord.mockResolvedValue({});
  mockPutWorkItem.mockResolvedValue({ id: 'wq-1' });
  mockClaimWork.mockResolvedValue([]);
  mockCloseWork.mockResolvedValue({ id: 'wq-1', status: 'done' });
});

describe('dispatch: an admin task becomes a queue item', () => {
  it('puts exactly one item in the queue carrying the task', async () => {
    mockGetRecord.mockResolvedValue({ id: 'task-1', title: 'Call the owner', status: 'pending', notes: 'context' });

    const res = await dispatchPOST(req('/api/admin/agent/dispatch', { taskId: 'task-1' }));
    const body = (await res.json()) as { success: boolean; workItemId: string; executionId: null };

    expect(body.success).toBe(true);
    expect(body.workItemId).toBe('wq-1');
    expect(body.executionId).toBeNull();
    expect(mockInsertRecord).not.toHaveBeenCalled();
    expect(mockPutWorkItem).toHaveBeenCalledTimes(1);
    const item = mockPutWorkItem.mock.calls[0][0] as Record<string, unknown>;
    expect(item.source).toBe('staff_task');
    expect(item.sourceRef).toBe('task-1');
    expect(item.title).toBe('Call the owner');
  });

  it('carries the instructions as the next action, because that is what a bot pulls on', async () => {
    mockGetRecord.mockResolvedValue({ id: 'task-2', title: 'Photograph unit 12', status: 'pending', priority: 'high' });

    await dispatchPOST(req('/api/admin/agent/dispatch', { taskId: 'task-2', instructions: 'Take the four photos and upload them' }));

    const item = mockPutWorkItem.mock.calls[0][0] as Record<string, unknown>;
    expect(item.nextAction).toBe('Take the four photos and upload them');
    expect(item.priority).toBe(20);
  });

  it('refuses a task that is already completed', async () => {
    mockGetRecord.mockResolvedValue({ id: 'task-1', title: 'Done already', status: 'completed' });
    const res = await dispatchPOST(req('/api/admin/agent/dispatch', { taskId: 'task-1' }));
    expect(res.status).toBe(409);
    expect(mockInsertRecord).not.toHaveBeenCalled();
  });

  it('refuses without admin auth', async () => {
    mockVerifyAdminRequest.mockResolvedValue({ authenticated: false });
    const res = await dispatchPOST(req('/api/admin/agent/dispatch', { taskId: 'task-1' }));
    expect(res.status).toBe(401);
  });
});

describe('claim: the PC takes one item from THE queue', () => {
  it('claims with a lease and a token, and opens the execution row that proves the run', async () => {
    mockClaimWork.mockResolvedValue([
      {
        id: 'wq-1',
        title: 'Call the owner',
        detail: 'context',
        lane: 'automation',
        next_action: 'Ring the owner and log the answer',
        source: 'staff_task',
        source_ref: 'task-1',
        claim_token: 'tok-1',
        lease_expires_at: '2026-12-22T12:00:00Z',
        attempts: 1,
      },
    ]);

    const res = await claimPOST(req('/api/local/agent/claim'));
    const body = (await res.json()) as {
      task: { id: string; name: string; workQueueId: string; claimToken: string; nextAction: string };
    };

    expect(mockClaimWork).toHaveBeenCalledWith('pc-agent', { limit: 1, leaseMinutes: 45 });
    expect(body.task.workQueueId).toBe('wq-1');
    expect(body.task.claimToken).toBe('tok-1');
    expect(body.task.name).toBe('Call the owner');
    expect(body.task.nextAction).toBe('Ring the owner and log the answer');
    const [table, row] = mockInsertRecord.mock.calls[0] as [string, Record<string, unknown>];
    expect(table).toBe('agent_executions');
    expect(row.status).toBe('claimed');
    expect((row.inputPayload as { workQueueId: string }).workQueueId).toBe('wq-1');
    expect((row.inputPayload as { claimToken: string }).claimToken).toBe('tok-1');
    // A staff task keeps closing on its own followups row when the result lands.
    expect((row.inputPayload as { taskId: string }).taskId).toBe('task-1');
  });

  it('answers with no task when the queue has nothing eligible', async () => {
    mockClaimWork.mockResolvedValue([]);
    const res = await claimPOST(req('/api/local/agent/claim'));
    const body = (await res.json()) as { ok: boolean; task: null };
    expect(body.ok).toBe(true);
    expect(body.task).toBeNull();
    expect(mockInsertRecord).not.toHaveBeenCalled();
  });

  it('refuses a wrong key', async () => {
    const res = await claimPOST(req('/api/local/agent/claim', undefined, { 'x-heartbeat-key': 'wrong' }));
    expect(res.status).toBe(401);
  });
});

describe('result: the outcome lands where the owner looks', () => {
  it('closes the execution and completes the task on success', async () => {
    mockGetRecord.mockImplementation(async (table: string) =>
      table === 'agent_executions'
        ? { id: 'exec-1', agentName: 'openclaw', taskName: 'Call the owner', status: 'claimed', inputPayload: { taskId: 'task-1' } }
        : { id: 'task-1', title: 'Call the owner', notes: 'context', status: 'pending' },
    );

    const res = await resultPOST(
      req('/api/local/agent/result', { executionId: 'exec-1', status: 'succeeded', output: 'Called, owner agreed', latencyMs: 1200 }),
    );
    const body = (await res.json()) as { ok: boolean; taskUpdated: boolean };

    expect(body.ok).toBe(true);
    expect(body.taskUpdated).toBe(true);
    const executionWrite = mockUpdateRecord.mock.calls.find((c) => c[0] === 'agent_executions');
    expect((executionWrite?.[2] as { status: string }).status).toBe('succeeded');
    const taskWrite = mockUpdateRecord.mock.calls.find((c) => c[0] === 'followups');
    expect((taskWrite?.[2] as { status: string }).status).toBe('completed');
    expect(String((taskWrite?.[2] as { notes: string }).notes)).toContain('Called, owner agreed');
    expect(mockRecordActivity).toHaveBeenCalled();
  });

  it('closes the queue item as done, with the execution row as its evidence', async () => {
    mockGetRecord.mockImplementation(async (table: string) =>
      table === 'agent_executions'
        ? { id: 'exec-9', status: 'claimed', inputPayload: { workQueueId: 'wq-9', claimToken: 'tok-9' } }
        : null,
    );

    const res = await resultPOST(
      req('/api/local/agent/result', { executionId: 'exec-9', status: 'succeeded', output: 'photos uploaded' }),
    );
    const body = (await res.json()) as { queue: string };

    expect(body.queue).toBe('done');
    const [id, token, outcome] = mockCloseWork.mock.calls[0] as [string, string, { outcome: string; evidence: string }];
    expect(id).toBe('wq-9');
    expect(token).toBe('tok-9');
    expect(outcome.outcome).toBe('done');
    expect(outcome.evidence).toContain('agent_executions/exec-9');
  });

  it('puts a failed item back in the queue instead of dropping it', async () => {
    mockGetRecord.mockImplementation(async (table: string) =>
      table === 'agent_executions'
        ? { id: 'exec-8', status: 'claimed', inputPayload: { workQueueId: 'wq-8', claimToken: 'tok-8' } }
        : null,
    );

    const res = await resultPOST(
      req('/api/local/agent/result', { executionId: 'exec-8', status: 'failed', error: 'executor exploded' }),
    );
    const body = (await res.json()) as { queue: string };

    expect(body.queue).toBe('requeued');
    expect((mockCloseWork.mock.calls[0][2] as { outcome: string }).outcome).toBe('requeue');
  });

  it('leaves the task open when the run failed', async () => {
    mockGetRecord.mockImplementation(async (table: string) =>
      table === 'agent_executions'
        ? { id: 'exec-2', status: 'claimed', inputPayload: { taskId: 'task-2' } }
        : { id: 'task-2', notes: null, status: 'pending' },
    );

    await resultPOST(req('/api/local/agent/result', { executionId: 'exec-2', status: 'failed', error: 'executor exploded' }));

    const taskWrite = mockUpdateRecord.mock.calls.find((c) => c[0] === 'followups');
    expect((taskWrite?.[2] as { status?: string }).status).toBeUndefined();
    expect(String((taskWrite?.[2] as { notes: string }).notes)).toContain('executor exploded');
  });

  it('is idempotent: a second report writes nothing', async () => {
    mockGetRecord.mockResolvedValue({ id: 'exec-3', status: 'succeeded' });
    const res = await resultPOST(req('/api/local/agent/result', { executionId: 'exec-3', status: 'succeeded', output: 'again' }));
    const body = (await res.json()) as { alreadyReported: boolean };
    expect(body.alreadyReported).toBe(true);
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown execution', async () => {
    mockGetRecord.mockResolvedValue(null);
    const res = await resultPOST(req('/api/local/agent/result', { executionId: 'nope', status: 'succeeded' }));
    expect(res.status).toBe(404);
  });
});
