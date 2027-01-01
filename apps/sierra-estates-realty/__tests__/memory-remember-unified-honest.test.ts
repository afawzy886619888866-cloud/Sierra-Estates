jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/models/schema', () => ({ COLLECTIONS: {} }));
jest.mock('@sierra-estates/db', () => ({
  getRecord: jest.fn(),
  updateRecord: jest.fn(),
  getSupabaseAdmin: jest.fn(),
  isSupabaseAdminConfigured: jest.fn(() => true),
}));
const busState = { write: jest.fn(), read: jest.fn(), delete: jest.fn() };
jest.mock('@sierra-estates/memory-engine', () => ({
  eccMemory: { getStats: jest.fn() },
  openMemoryClient: { add: jest.fn() },
  sharedMemory: busState,
  validateMemorySafety: jest.fn(),
}));

import { getSupabaseAdmin } from '@sierra-estates/db';
import { validateMemorySafety } from '@sierra-estates/memory-engine';
import { MemoryService } from '@/lib/services/memory-service';

const input = { agentId: 'analytics', category: 'kpi', key: 'units:count', value: { count: 3 } };

/** A Supabase admin client whose `unified_memory` upsert answers as told. */
function clientWithUpsert(upsert: jest.Mock) {
  (getSupabaseAdmin as jest.Mock).mockReturnValue({ from: jest.fn(() => ({ upsert })) });
}

describe('MemoryService.rememberUnified answers for the write that matters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (validateMemorySafety as jest.Mock).mockImplementation(() => undefined);
    busState.write.mockResolvedValue({});
    busState.delete.mockResolvedValue(undefined);
  });

  it('answers ok:true only once the row is in unified_memory', async () => {
    clientWithUpsert(jest.fn().mockResolvedValue({ error: null }));
    const r = await MemoryService.rememberUnified(input);
    expect(r.ok).toBe(true);
    expect(r.storedIn).toEqual(['sharedMemory', 'supabase:unified_memory']);
  });

  it('answers ok:false when the upsert returns an error, even though the bus write succeeded', async () => {
    clientWithUpsert(jest.fn().mockResolvedValue({ error: { message: 'invalid input syntax for type bigint' } }));
    const r = await MemoryService.rememberUnified(input);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('invalid input syntax for type bigint');
    expect(r.storedIn).not.toContain('supabase:unified_memory');
  });

  it('answers ok:false when the upsert throws', async () => {
    clientWithUpsert(jest.fn().mockRejectedValue(new Error('connection refused')));
    const r = await MemoryService.rememberUnified(input);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('connection refused');
    expect(busState.delete).toHaveBeenCalledWith('analytics:units:count');
    expect(r.storedIn).toEqual([]);
  });

  it('takes the un-persisted value back off the bus when the durable write fails', async () => {
    clientWithUpsert(jest.fn().mockResolvedValue({ error: { message: 'boom' } }));
    await MemoryService.rememberUnified(input);
    expect(busState.delete).toHaveBeenCalledWith('analytics:units:count');
  });

  it('leaves the bus value alone when the durable write succeeds', async () => {
    clientWithUpsert(jest.fn().mockResolvedValue({ error: null }));
    await MemoryService.rememberUnified(input);
    expect(busState.delete).not.toHaveBeenCalled();
  });

  it('answers ok:false with unified_memory_unavailable when no database client is configured', async () => {
    (getSupabaseAdmin as jest.Mock).mockReturnValue(null);
    const r = await MemoryService.rememberUnified(input);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('unified_memory_unavailable');
    expect(r.storedIn).toEqual(['sharedMemory']);
  });

  it('answers ok:false with nothing stored when neither the bus nor the database is available', async () => {
    (getSupabaseAdmin as jest.Mock).mockReturnValue(null);
    busState.write.mockRejectedValue(new Error('bus down'));
    const r = await MemoryService.rememberUnified(input);
    expect(r.ok).toBe(false);
    expect(r.storedIn).toEqual([]);
  });

  it('still answers ok:true when only the bus fails: the row is durable', async () => {
    busState.write.mockRejectedValue(new Error('bus down'));
    clientWithUpsert(jest.fn().mockResolvedValue({ error: null }));
    const r = await MemoryService.rememberUnified(input);
    expect(r.ok).toBe(true);
    expect(r.storedIn).toEqual(['supabase:unified_memory']);
  });

  it('blocks unsafe content before any write, as before', async () => {
    (validateMemorySafety as jest.Mock).mockImplementation(() => {
      throw new Error('secret-like content');
    });
    clientWithUpsert(jest.fn().mockResolvedValue({ error: null }));
    const r = await MemoryService.rememberUnified(input);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('secret-like content');
    expect(busState.write).not.toHaveBeenCalled();
  });
});
