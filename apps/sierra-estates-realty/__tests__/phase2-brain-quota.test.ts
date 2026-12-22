import { NextRequest } from 'next/server';

const listRecordsMock = jest.fn();
const insertRecordMock = jest.fn();
const updateRecordMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => listRecordsMock(...args),
  insertRecord: (...args: unknown[]) => insertRecordMock(...args),
  updateRecord: (...args: unknown[]) => updateRecordMock(...args),
  getRecord: jest.fn().mockResolvedValue(null),
  getSupabaseAdmin: jest.fn(() => ({})),
  isSupabaseAdminConfigured: () => false,
}));

jest.mock('@sierra-estates/memory-engine', () => {
  const actual = jest.requireActual('@sierra-estates/memory-engine');
  return {
    ...actual,
    sharedMemory: {
      write: jest.fn().mockResolvedValue(undefined),
      read: jest.fn().mockResolvedValue(null),
    },
    openMemoryClient: {
      add: jest.fn().mockResolvedValue(undefined),
    },
    eccMemory: {
      getStats: jest.fn(() => ({
        totalEntities: 0,
        totalHotDeals: 0,
        totalEpisodes: 0,
        totalWorkingSessions: 0,
      })),
    },
  };
});

import {
  clearProviderCooldowns,
  getApiFactoryQuotaSummary,
  isProviderCoolingDown,
  markProviderCooldown,
  routeWithFreeQuota,
} from '@/lib/llm/agent-router';
import { MemoryService } from '@/lib/services/memory-service';
import { GET as idleSelfImproveGET } from '@/app/(en)/api/cron/idle-self-improve/route';

describe('Phase 2 API Factory quota + One Big Brain + Idle Self-Improve', () => {
  const realFetch = global.fetch;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    clearProviderCooldowns();
    listRecordsMock.mockReset();
    insertRecordMock.mockReset();
    updateRecordMock.mockReset();
    process.env.GROQ_API_KEY = 'dummy-groq-key';
    process.env.CEREBRAS_API_KEY = 'dummy-cerebras-key';
  });

  afterEach(() => {
    global.fetch = realFetch;
    process.env = { ...savedEnv };
  });

  it('tracks provider cooldowns and skips cooled providers in routeWithFreeQuota + getApiFactoryQuotaSummary', async () => {
    listRecordsMock.mockResolvedValue([
      {
        id: 1,
        slug: 'groq',
        label: 'Groq',
        kind: 'openai-compat',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKeyEnv: 'GROQ_API_KEY',
        defaultModel: 'llama-3.1-8b-instant',
        enabled: true,
        priority: 20,
        models: [{ id: 'llama-3.1-8b-instant' }],
        health: { status: 'ok', latencyMs: 120 },
      },
      {
        id: 2,
        slug: 'cerebras',
        label: 'Cerebras',
        kind: 'openai-compat',
        baseUrl: 'https://api.cerebras.ai/v1',
        apiKeyEnv: 'CEREBRAS_API_KEY',
        defaultModel: 'llama3.1-8b',
        enabled: true,
        priority: 20,
        models: [{ id: 'llama3.1-8b' }],
        health: { status: 'ok', latencyMs: 150 },
      },
    ]);

    markProviderCooldown('groq', 60_000);
    expect(isProviderCoolingDown('groq')).toBe(true);
    expect(isProviderCoolingDown('cerebras')).toBe(false);

    const summary = await getApiFactoryQuotaSummary();
    expect(summary.costTier).toBe('free-$0');
    expect(summary.coolingDownSlugs).toContain('groq');
    expect(summary.healthySlugs).toContain('cerebras');
    expect(summary.activeReadyCount).toBe(1);

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"summary":"ok"}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    }) as unknown as typeof fetch;

    const routed = await routeWithFreeQuota({
      agent: 'rag-harness',
      task: 'unit-test',
      preferFast: true,
      messages: [{ role: 'user', content: 'ping' }],
    });

    expect(routed.ok).toBe(true);
    expect(routed.provider).toBe('cerebras');
  });

  it('blocks secret-shaped strings before writing to Unified Brain memory', async () => {
    const fakeSecretToken = 'ghp_' + 'A'.repeat(24);
    const res = await MemoryService.rememberUnified({
      agentId: 'harness-engineer',
      category: 'audit',
      key: 'bad-secret-test',
      value: { note: `leaked token ${fakeSecretToken}` },
    });

    expect(res.ok).toBe(false);
    expect(res.storedIn).toEqual([]);
    expect(res.error).toContain('Safety Violation');
  });

  it('rejects unauthenticated requests to /api/cron/idle-self-improve with 401', async () => {
    delete process.env.CRON_SECRET;
    const req = new NextRequest('https://sierra-estates.net/api/cron/idle-self-improve', {
      method: 'GET',
    });
    const res = await idleSelfImproveGET(req);
    expect(res.status).toBe(401);
  });
});
