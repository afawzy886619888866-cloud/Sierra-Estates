/**
 * THE FLEET STATUS ROUTE REPORTS WHAT AGENTS SEND. IT INVENTS NOTHING. (2027-01-02)
 * ───────────────────────────────────────────────────────────────────────────────
 * /api/internal/agents/status is what the admin's Agents panel reads. Until
 * this date its roster carried ten agents stamped ONLINE with made-up loads and
 * a heartbeat of "now" on every request, its insights block was one sentence
 * written by hand with a confidence of 0.96, and a POST without a status was
 * answered as ONLINE at 50% load. No process reported any of it.
 *
 * RULES.md R29: a live badge is only ever attached to state read from the thing
 * itself; if the state cannot be read, the surface says unknown.
 *
 * The contract pinned here:
 *   - a roster entry with no heartbeat reports UNKNOWN, with no load and no time;
 *   - only a heartbeat this route received makes an agent ONLINE, and it keeps
 *     the time it was received;
 *   - a POST that does not say a status is refused, not guessed.
 */
import { GET, POST } from '@/app/(en)/api/internal/agents/status/route';

function post(body: unknown) {
  return POST(new Request('https://sierra-estates.net/api/internal/agents/status', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }) as never);
}

describe('/api/internal/agents/status — reported, never assumed', () => {
  it('lists the roster as UNKNOWN until something reports for it', async () => {
    const data = await (await GET()).json();

    expect(data.agents.length).toBeGreaterThan(0);
    for (const agent of data.agents) {
      if (agent.id === 'test-reporter') continue;
      expect(agent.isSimulated).toBe(true);
      expect(agent.status).toBe('UNKNOWN');
      expect(agent.heartbeat).toBeNull();
      expect(agent.load).toBeUndefined();
    }
  });

  it('counts as reporting only the agents that sent a heartbeat', async () => {
    const before = await (await GET()).json();
    const reportingBefore = before.reportingAgents;

    const sent = await (await post({ id: 'test-reporter', name: 'Test Reporter', status: 'RUNNING', role: 'test' })).json();
    expect(sent.success).toBe(true);

    const after = await (await GET()).json();
    expect(after.reportingAgents).toBe(reportingBefore + 1);
    const reporter = after.agents.find((a: { id: string }) => a.id === 'test-reporter');
    expect(reporter.isSimulated).toBe(false);
    expect(reporter.status).toBe('RUNNING');
    expect(typeof reporter.heartbeat).toBe('string');
    expect(reporter.load).toBeUndefined();
  });

  it('a roster agent reports the status it was given, at the time it was given', async () => {
    await post({ id: 'sierra-bot', status: 'DEGRADED', load: '71%' });

    const data = await (await GET()).json();
    const bot = data.agents.find((a: { id: string }) => a.id === 'sierra-bot');
    expect(bot.isSimulated).toBe(false);
    expect(bot.status).toBe('DEGRADED');
    expect(bot.load).toBe('71%');
    expect(Date.parse(bot.heartbeat)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('refuses a POST that does not say a status instead of answering ONLINE', async () => {
    const res = await post({ id: 'silent-agent', name: 'Silent' });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.success).toBe(false);
  });

  it('refuses a status outside the vocabulary', async () => {
    const res = await post({ id: 'odd-agent', status: 'VERY ONLINE' });
    expect(res.status).toBe(400);
  });

  it('refuses a POST without an agent id', async () => {
    const res = await post({ status: 'ONLINE' });
    expect(res.status).toBe(400);
  });

  it('serves no hand-written insight', async () => {
    const data = await (await GET()).json();
    expect(data.insightsSummary).toBeNull();
  });
});
