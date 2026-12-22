/**
 * Tests: the task-pickup path (2026-12-18).
 *
 * The path that did not exist: an admin task becomes an agent execution,
 * reaches the owner's PC, and comes back with a result the owner can see.
 *
 * Three routes, and what must hold for each:
 *   dispatch  — admin only, refuses a completed task, queues exactly one
 *               execution carrying the task's content.
 *   claim     — local-agent auth only, takes the OLDEST queued row, flips it to
 *               claimed before answering so two runners cannot take one task.
 *   result    — local-agent auth only, unknown id is a 404, a second report is
 *               idempotent, the execution closes with the output, the task gets
 *               the result appended and is completed on success.
 */
import { NextRequest } from 'next/server';

const mockGetRecord = jest.fn();
const mockListRecords = jest.fn();
const mockInsertRecord = jest.fn();
const mockUpdateRecord = jest.fn();
const mockVerifyAdminRequest = jest.fn();
const mockVerifyAgentToken = jest.fn();
const mockRecordActivity = jest.fn();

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
});

describe('dispatch: an admin task becomes an execution', () => {
  it('queues exactly one execution carrying the task', async () => {
    mockGetRecord.mockResolvedValue({ id: 'task-1', title: 'Call the owner', status: 'pending', notes: 'context' });

    const res = await dispatchPOST(req('/api/admin/agent/dispatch', { taskId: 'task-1' }));
    const body = (await res.json()) as { success: boolean; executionId: string };

    expect(body.success).toBe(true);
    expect(mockInsertRecord).toHaveBeenCalledTimes(1);
    const [table, row] = mockInsertRecord.mock.calls[0] as [string, Record<string, unknown>];
    expect(table).toBe('agent_executions');
    expect(row.status).toBe('queued');
    expect(row.agentName).toBe('openclaw');
    expect((row.inputPayload as { taskId: string }).taskId).toBe('task-1');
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

describe('claim: the PC takes the oldest queued task', () => {
  it('claims before answering so two runners cannot take one task', async () => {
    mockListRecords.mockResolvedValue([
      { id: 'exec-1', agentName: 'openclaw', taskName: 'Call the owner', status: 'queued', inputPayload: { taskId: 'task-1' } },
    ]);

    const res = await claimPOST(req('/api/local/agent/claim'));
    const body = (await res.json()) as { task: { id: string; name: string; taskId: string } };

    expect(body.task.id).toBe('exec-1');
    expect(body.task.taskId).toBe('task-1');
    expect(mockUpdateRecord).toHaveBeenCalledWith('agent_executions', 'exec-1', { status: 'claimed' });
    // Oldest first.
    expect((mockListRecords.mock.calls[0][1] as { orderBy: { ascending: boolean } }).orderBy.ascending).toBe(true);
  });

  it('answers with no task when the queue is empty', async () => {
    mockListRecords.mockResolvedValue([]);
    const res = await claimPOST(req('/api/local/agent/claim'));
    const body = (await res.json()) as { ok: boolean; task: null };
    expect(body.ok).toBe(true);
    expect(body.task).toBeNull();
    expect(mockUpdateRecord).not.toHaveBeenCalled();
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
