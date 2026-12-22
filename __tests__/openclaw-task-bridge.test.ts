import { describe, expect, it } from 'vitest';
import {
  OPENCLAW_KEY_ENV,
  OPENCLAW_OWNER_ENV,
  authorizeOpenClaw,
  configuredOwner,
  isOwnerId,
  isWritableStatus,
  keysMatch,
  shapeTask,
  taskBelongsTo,
} from '@/lib/openclaw/task-bridge';

const KEY = 'k'.repeat(48);

describe('openclaw task bridge — the door', () => {
  it('fails closed when the deployment has no key', () => {
    const result = authorizeOpenClaw(`Bearer ${KEY}`, {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(503);
    }
  });

  it('refuses a missing or non-bearer header', () => {
    const env = { [OPENCLAW_KEY_ENV]: KEY };
    for (const header of [null, undefined, '', KEY, `Basic ${KEY}`, 'Bearer ']) {
      const result = authorizeOpenClaw(header, env);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.status).toBe(401);
    }
  });

  it('refuses a wrong key of the same length', () => {
    const env = { [OPENCLAW_KEY_ENV]: KEY };
    const wrong = 'x'.repeat(KEY.length);
    expect(authorizeOpenClaw(`Bearer ${wrong}`, env).ok).toBe(false);
  });

  it('admits the configured key, case-insensitively on the scheme', () => {
    const env = { [OPENCLAW_KEY_ENV]: KEY };
    expect(authorizeOpenClaw(`Bearer ${KEY}`, env).ok).toBe(true);
    expect(authorizeOpenClaw(`bearer ${KEY}`, env).ok).toBe(true);
  });

  it('compares keys without a length leak', () => {
    expect(keysMatch('abc', 'abc')).toBe(true);
    expect(keysMatch('abc', 'abcd')).toBe(false);
    expect(keysMatch('', 'a')).toBe(false);
  });
});

describe('openclaw task bridge — the owner', () => {
  it('reads the configured owner and treats blank as unset', () => {
    expect(configuredOwner({ [OPENCLAW_OWNER_ENV]: ' claw@sierra-estates.net ' })).toBe(
      'claw@sierra-estates.net',
    );
    expect(configuredOwner({ [OPENCLAW_OWNER_ENV]: '   ' })).toBeNull();
    expect(configuredOwner({})).toBeNull();
  });

  it('tells a profiles uuid from an email', () => {
    expect(isOwnerId('7f3a1b2c-4d5e-4f60-8a9b-0c1d2e3f4a5b')).toBe(true);
    expect(isOwnerId('claw@sierra-estates.net')).toBe(false);
  });

  it('only claims tasks assigned to that owner', () => {
    const id = '7f3a1b2c-4d5e-4f60-8a9b-0c1d2e3f4a5b';
    expect(taskBelongsTo({ agentId: id }, id)).toBe(true);
    expect(taskBelongsTo({ agent_id: id.toUpperCase() }, id)).toBe(true);
    expect(taskBelongsTo({ agentId: 'someone-else' }, id)).toBe(false);
    expect(taskBelongsTo({}, id)).toBe(false);
  });
});

describe('openclaw task bridge — the write', () => {
  it('allows only the four statuses a machine may set', () => {
    expect(isWritableStatus('in_progress')).toBe(true);
    expect(isWritableStatus('waiting')).toBe(true);
    expect(isWritableStatus('completed')).toBe(true);
    expect(isWritableStatus('pending')).toBe(true);
    // Cancelling a task stays a human decision, and overdue/deferred are system states.
    for (const denied of ['cancelled', 'overdue', 'deferred', '', null, 7, {}]) {
      expect(isWritableStatus(denied)).toBe(false);
    }
  });
});

describe('openclaw task bridge — the payload', () => {
  it('hands over the task and nothing around it', () => {
    const shaped = shapeTask({
      id: 'task-1',
      title: 'اتصل بالمالك',
      notes: 'اسأل عن الصور',
      type: 'call',
      priority: 'high',
      status: 'pending',
      due_at: '2026-12-21T10:00:00.000Z',
      waiting_on: null,
      promised_by: null,
      created_at: '2026-12-20T09:00:00.000Z',
      updated_at: '2026-12-20T09:00:00.000Z',
      // Nothing below may survive the whitelist.
      agent_id: '7f3a1b2c-4d5e-4f60-8a9b-0c1d2e3f4a5b',
      linked_type: 'unit',
      linked_id: 'REH-S-2120',
      capture_text: 'المالك قال كذا',
      created_by: 'someone',
    });

    expect(shaped).not.toBeNull();
    expect(Object.keys(shaped ?? {}).sort()).toEqual(
      [
        'createdAt',
        'dueAt',
        'id',
        'notes',
        'priority',
        'promisedBy',
        'status',
        'title',
        'type',
        'updatedAt',
        'waitingOn',
      ].sort(),
    );
    expect(JSON.stringify(shaped)).not.toContain('REH-S-2120');
    expect(JSON.stringify(shaped)).not.toContain('المالك قال كذا');
  });

  it('drops a row that cannot be a task', () => {
    expect(shapeTask({ id: 'x', title: 'y' })).toBeNull();
    expect(shapeTask({})).toBeNull();
  });
});
