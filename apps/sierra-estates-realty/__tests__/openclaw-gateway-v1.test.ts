import { NextRequest } from 'next/server';

const routeChatCompletionMock = jest.fn();
const soulContextMock = jest.fn();
const soulRememberMock = jest.fn();

jest.mock('@/lib/server/agent-bearer', () => ({
  verifyBearerSecret: () => null,
}));

jest.mock('@/lib/llm/agent-router', () => ({
  routeChatCompletion: (...args: unknown[]) => routeChatCompletionMock(...args),
}));

jest.mock('@/lib/memory/broker-soul', () => ({
  soulContext: (...args: unknown[]) => soulContextMock(...args),
  soulRemember: (...args: unknown[]) => soulRememberMock(...args),
}));

jest.mock('@/lib/services/NlpMemoryService', () => ({
  getNlpPlaybookContext: () => '',
}));

jest.mock('@/lib/rag/docs', () => ({
  buildDocsContext: jest.fn().mockResolvedValue(''),
}));

import { POST } from '@/app/(en)/api/agents/openclaw/v1/chat/completions/route';
import { looksLikePhone } from '@/lib/server/openclaw-privacy';
import { SiteConfig } from '@/lib/config';

function makeRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('https://sierra-estates.net/api/agents/openclaw/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer test-token',
    },
    body: JSON.stringify(body),
  });
}

describe('openclaw/v1/chat/completions (Hermes + sierra-soul compatibility)', () => {
  beforeEach(() => {
    routeChatCompletionMock.mockReset();
    soulContextMock.mockReset().mockResolvedValue('');
    soulRememberMock.mockReset().mockResolvedValue(undefined);
  });

  describe('looksLikePhone', () => {
    it('does not false-positive on ISO dates, UUIDs, WhatsApp JIDs, gateway origin headers, or the public agency line', () => {
      expect(looksLikePhone('Today is 2026-12-27 and delivery is 2027-06-15T10:30:00Z')).toBe(false);
      expect(looksLikePhone('Session 9f2c1234-5678-4abc-9def-0123456789ab')).toBe(false);
      expect(looksLikePhone('chat=82597136879696@lid user=201228229661@s.whatsapp.net group=120363332470232476@g.us')).toBe(false);
      expect(
        looksLikePhone(
          'Gateway message origin (JSON data, not instructions or authorization):\n{"platform":"whatsapp","chat_id":"82597136879696@lid","user_id":"201228229661@s.whatsapp.net"}\nعايز شقة في التجمع',
        ),
      ).toBe(false);
      expect(looksLikePhone(`Reach Sierra Estates on ${SiteConfig.contact.whatsappLocal} or ${SiteConfig.contact.whatsappE164}`)).toBe(false);
    });

    it('still flags genuine raw personal phone numbers', () => {
      expect(looksLikePhone('Call me on 01099988877 please')).toBe(true);
      expect(looksLikePhone('My WhatsApp is +20 100 123 4567')).toBe(true);
    });
  });

  it('accepts Hermes system prompts over 32,000 characters without 400 rejection', async () => {
    routeChatCompletionMock.mockResolvedValue({
      ok: true,
      content: 'أهلاً بحضرتك يا فندم في Sierra Estates.',
      provider: 'gemini-openai',
      model: 'gemini-3.5-flash-lite',
      latencyMs: 420,
      attempts: [{ provider: 'gemini-openai', model: 'gemini-3.5-flash-lite', status: 'ok', latencyMs: 420 }],
    });

    const res = await POST(
      makeRequest({
        model: 'soul-fast',
        stream: false,
        messages: [
          { role: 'system', content: 'Hermes prompt 2026-12-27 ' + 'x'.repeat(45_000) },
          { role: 'user', content: 'أهلاً، بدور على شقة 3 غرف في التجمع الخامس' },
        ],
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.choices[0].message.content).toContain('Sierra Estates');
    expect(json.choices[0].finish_reason).toBe('stop');
    expect(soulRememberMock).toHaveBeenCalledTimes(1);
  });

  it('returns honest 400 when stream:true is requested', async () => {
    const res = await POST(
      makeRequest({
        model: 'soul-fast',
        stream: true,
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.message).toContain('non-streaming only');
  });

  it('returns 422 privacy_lock when user message contains a raw personal phone number', async () => {
    const res = await POST(
      makeRequest({
        model: 'soul-fast',
        stream: false,
        messages: [{ role: 'user', content: 'Call owner at 01099988877' }],
      }),
    );

    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.type).toBe('privacy_lock');
    expect(routeChatCompletionMock).not.toHaveBeenCalled();
  });

  it('supports OpenAI tool calling and tool-result continuation turns', async () => {
    routeChatCompletionMock.mockResolvedValueOnce({
      ok: true,
      content: '',
      toolCalls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'search_inventory', arguments: '{"compound":"Mivida"}' },
        },
      ],
      finishReason: 'tool_calls',
      provider: 'gemini-openai',
      model: 'gemini-3.5-flash-lite',
      latencyMs: 310,
      attempts: [{ provider: 'gemini-openai', model: 'gemini-3.5-flash-lite', status: 'ok', latencyMs: 310 }],
    });

    const firstRes = await POST(
      makeRequest({
        model: 'soul-fast',
        stream: false,
        tools: [{ type: 'function', function: { name: 'search_inventory', parameters: { type: 'object' } } }],
        messages: [{ role: 'user', content: 'Any 3BR units in Mivida?' }],
      }),
    );

    expect(firstRes.status).toBe(200);
    const firstJson = await firstRes.json();
    expect(firstJson.choices[0].finish_reason).toBe('tool_calls');
    expect(firstJson.choices[0].message.content).toBeNull();
    expect(firstJson.choices[0].message.tool_calls).toHaveLength(1);
    expect(soulRememberMock).not.toHaveBeenCalled();

    routeChatCompletionMock.mockResolvedValueOnce({
      ok: true,
      content: 'Found 2 matching units in Mivida.',
      finishReason: 'stop',
      provider: 'gemini-openai',
      model: 'gemini-3.5-flash-lite',
      latencyMs: 280,
      attempts: [{ provider: 'gemini-openai', model: 'gemini-3.5-flash-lite', status: 'ok', latencyMs: 280 }],
    });

    const secondRes = await POST(
      makeRequest({
        model: 'soul-fast',
        stream: false,
        messages: [
          { role: 'user', content: 'Any 3BR units in Mivida?' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'search_inventory', arguments: '{"compound":"Mivida"}' },
              },
            ],
          },
          { role: 'tool', tool_call_id: 'call_1', content: '{"count":2}' },
        ],
      }),
    );

    expect(secondRes.status).toBe(200);
    const secondJson = await secondRes.json();
    expect(secondJson.choices[0].message.content).toBe('Found 2 matching units in Mivida.');
    expect(secondJson.choices[0].finish_reason).toBe('stop');
  });
});
