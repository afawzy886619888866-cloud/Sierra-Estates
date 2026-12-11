jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/llm/agent-router', () => ({ routeChatCompletion: jest.fn() }));
jest.mock('@sierra-estates/db', () => ({
  insertRecord: jest.fn(async () => ({ id: 1 })),
  listRecords: jest.fn(),
  updateRecord: jest.fn(),
  countRecords: jest.fn(),
  getSupabaseAdmin: jest.fn(),
}));
const mockRememberUnified = jest.fn(async () => ({ ok: true, id: 'x', storedIn: [] as string[] }));
jest.mock('@/lib/services/memory-service', () => ({ MemoryService: { rememberUnified: mockRememberUnified } }));

import { soulRemember } from '@/lib/memory/broker-soul';

describe('broker Soul feeds unified_memory', () => {
  beforeEach(() => mockRememberUnified.mockClear());

  it('mirrors insights into unified_memory', async () => {
    const r = await soulRemember({ kind: 'insight', agent: 'a', content: 'Owners reply fastest before noon', importance: 4 });
    expect(r.ok).toBe(true);
    expect(mockRememberUnified).toHaveBeenCalledTimes(1);
    const arg = (mockRememberUnified.mock.calls[0] as unknown[])[0] as { category: string; key: string };
    expect(arg.category).toBe('broker_soul:insight');
    expect(arg.key.startsWith('soul:')).toBe(true);
  });

  it('keeps low-importance raw observations out of the main memory', async () => {
    await soulRemember({ kind: 'observation', agent: 'a', content: 'saw a message', importance: 2 });
    expect(mockRememberUnified).not.toHaveBeenCalled();
  });

  it('never fails the Soul write when the mirror throws', async () => {
    mockRememberUnified.mockRejectedValueOnce(new Error('boom'));
    const r = await soulRemember({ kind: 'fact', agent: 'a', content: 'fact one', importance: 3 });
    expect(r.ok).toBe(true);
  });
});
