import { NextRequest, NextResponse } from 'next/server';

type AgentStatus = 'ONLINE' | 'RUNNING' | 'IDLE' | 'READY' | 'DEGRADED';
const AGENT_STATUSES: readonly AgentStatus[] = ['ONLINE', 'RUNNING', 'IDLE', 'READY', 'DEGRADED'];

interface AgentHeartbeat {
  id: string;
  name: string;
  // UNKNOWN is not a status an agent can send; it is what the roster says for an
  // agent that has sent nothing.
  status: AgentStatus | 'UNKNOWN';
  role: string;
  load?: string;
  /** The model the agent says it runs on. Only the agent's own heartbeat sets it. */
  model?: string;
  /** The count of items the agent says it has processed. Only its own heartbeat sets it. */
  itemsProcessed?: number;
  /** When this route received the heartbeat; null for a roster entry nobody has reported for. */
  heartbeat: string | null;
  needs?: string[];
  missingSecrets?: string[];
  docLink?: string;
  isSimulated?: boolean;
}

// Heartbeats this route has received, by agent id. In memory: it lives as long
// as the Worker instance does, which is why a heartbeat carries its own time.
const liveHeartbeats = new Map<string, AgentHeartbeat>();

function getDefaultFleet(): AgentHeartbeat[] {
  // The roster names the agents the project intends to run, with what each one
  // needs. It is a roster, not a status: until an agent POSTs a heartbeat for
  // its id, its status here is UNKNOWN, with no load and no time (RULES.md R29).
  // Until 2027-01-02 every entry was stamped ONLINE with a made-up load and a
  // heartbeat of "now" on each request, and the admin's Agents panel showed
  // "10 / 10 active" for a fleet nothing was reporting on.
  const fleet: AgentHeartbeat[] = [
    {
      id: 'sierra-bot',
      name: 'Sierra Bot (AI Concierge)',
      status: 'UNKNOWN',
      role: 'Primary client inquiry & Arabic intake',
      heartbeat: null,
      needs: ['HUGGINGFACE_API_KEY', 'Supabase Postgres Access'],
      missingSecrets: process.env.HUGGINGFACE_API_KEY || process.env.HF_TOKEN ? [] : ['HUGGINGFACE_API_KEY (optional for DeepSeek-R1 inference)'],
      docLink: '/docs/roles.md#1-ai-concierge-lead',
    },
    {
      id: 'laila-bilingual',
      name: 'Laila / Lola (Bilingual Specialist)',
      status: 'UNKNOWN',
      role: 'Gulf dialect parsing & instant translation',
      heartbeat: null,
      needs: ['Arabic NLP tokenizer', 'Compound dictionary'],
      missingSecrets: [],
      docLink: '/docs/roles.md#1-ai-concierge-lead',
    },
    {
      id: 'stage9-closer',
      name: 'Stage-9 Closer (Deal & Contract)',
      status: 'UNKNOWN',
      role: 'Automated contract generation & negotiations',
      heartbeat: null,
      needs: ['DocuSign Template', 'EGP Escrow Schema'],
      missingSecrets: [],
      docLink: '/docs/roles.md#3-stage-9-closer-deal-engine',
    },
    {
      id: 'openclaw-architect',
      name: 'OpenClaw Architect',
      status: 'UNKNOWN',
      role: 'Autonomous memory grounding & WhatsApp scraper runner',
      heartbeat: null,
      needs: ['Obsidian Memory Store', 'File System Access'],
      missingSecrets: [],
      docLink: '/docs/roles.md#4-openclaw-architect',
    },
    {
      id: 'the-curator',
      name: 'The Curator (S3-S5 Valuation)',
      status: 'UNKNOWN',
      role: 'Cairo AVM, price adjustment & deduplication',
      heartbeat: null,
      needs: ['PropertyFinder Syndication', 'AVM Historical Weights'],
      missingSecrets: process.env.PROPERTY_FINDER_API_KEY ? [] : ['PROPERTY_FINDER_API_KEY (required for live syndication)'],
      docLink: '/docs/roles.md#2-the-curator--scribe',
    },
    {
      id: 'the-scribe',
      name: 'The Scribe (S1-S2 Ingestion)',
      status: 'UNKNOWN',
      role: 'Raw WhatsApp & listing text parser',
      heartbeat: null,
      needs: ['Raw Message Ingestion Queue'],
      missingSecrets: [],
      docLink: '/docs/roles.md#2-the-curator--scribe',
    },
    {
      id: 'insights-agent',
      name: 'Strategic Market Insights Agent',
      status: 'UNKNOWN',
      role: 'DeepSeek AVM market liquidity & pricing analysis',
      heartbeat: null,
      needs: ['Pub/Sub ai.recommendations', 'Harness Benchmark Suite'],
      missingSecrets: [],
      docLink: '/docs/roles.md#5-market-insights-agent',
    },
    {
      id: 'sierra-ops',
      name: 'Sierra Deployment Ops',
      status: 'UNKNOWN',
      role: 'CI/CD pipeline, Cloudflare deployments & Sentry monitoring',
      heartbeat: null,
      needs: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'SENTRY_DSN'],
      missingSecrets: [
        ...(!process.env.CLOUDFLARE_API_TOKEN ? ['CLOUDFLARE_API_TOKEN'] : []),
        ...(!process.env.CLOUDFLARE_ACCOUNT_ID ? ['CLOUDFLARE_ACCOUNT_ID'] : []),
      ],
      docLink: '/docs/roles.md#6-devops--infrastructure',
    },
    {
      id: 'vertex-omni',
      name: 'Vertex Omni (Vision & Photos)',
      status: 'UNKNOWN',
      role: 'Photo Analysis, Room Tagging & Missing Photo Radar',
      heartbeat: null,
      needs: ['Gemini 2.5 Flash', 'Vision API'],
      missingSecrets: [],
      docLink: '/docs/roles.md#2-the-curator--scribe',
    },
    {
      id: 'pf-syndicator',
      name: 'Property Finder Syndicator',
      status: 'UNKNOWN',
      role: 'Portal feed sync & rapid lead ingestion (<45s)',
      heartbeat: null,
      needs: ['PropertyFinder Syndication', 'Inbound Webhook'],
      missingSecrets: process.env.PROPERTY_FINDER_API_KEY ? [] : ['PROPERTY_FINDER_API_KEY (optional for live syndication)'],
      docLink: '/docs/roles.md#2-the-curator--scribe',
    },
  ];
  return fleet.map((agent) => ({ ...agent, isSimulated: true }));
}

export async function GET() {
  const defaultFleet = getDefaultFleet();

  // An agent is in one of two states here: it has sent a heartbeat to this
  // route, which is kept with the time it arrived, or it has not, and the
  // roster entry stands as UNKNOWN.
  const roster = defaultFleet.map(agent => {
    const live = liveHeartbeats.get(agent.id);
    if (live) {
      return { ...agent, ...live, isSimulated: false };
    }
    return agent;
  });
  // An agent that reports without being on the roster is listed too: what it
  // sent is the evidence, the roster is only a starting list.
  const rosterIds = new Set(roster.map(agent => agent.id));
  const agents = [...roster, ...[...liveHeartbeats.values()].filter(live => !rosterIds.has(live.id)).map(live => ({ ...live, isSimulated: false }))];
  const simulatedAgentCount = agents.filter(a => a.isSimulated).length;
  const reportingAgents = agents.filter(a => !a.isSimulated).length;

  const orchestratorUrl = process.env.ORCHESTRATOR_URL || process.env.NEXT_PUBLIC_ORCHESTRATOR_URL || 'http://127.0.0.1:3000';
  const orchestratorToken = process.env.ORCHESTRATOR_TOKEN ? 'configured' : 'dev-fallback-active';

  // Each row says what was read to get it: a value from the environment, or
  // UNKNOWN where nothing can be read. None of them is a liveness probe.
  const systemNeeds = [
    {
      name: 'ORCHESTRATOR_URL',
      status: 'READY',
      value: orchestratorUrl,
      description: 'Base endpoint for AI Orchestrator service',
    },
    {
      name: 'ORCHESTRATOR_TOKEN',
      status: process.env.ORCHESTRATOR_TOKEN ? 'READY' : 'DEV_MODE',
      value: orchestratorToken,
      description: 'Bearer token for orchestrator security guardrails',
    },
    {
      name: 'Pub/Sub ai.recommendations',
      status: 'UNKNOWN',
      value: 'Not measured',
      description: 'Nothing reports whether this stream exists or is running',
    },
    {
      name: 'PropertyFinder Connector',
      status: process.env.PROPERTY_FINDER_API_KEY ? 'KEY PRESENT' : 'NO KEY',
      value: process.env.PROPERTY_FINDER_API_KEY ? 'PROPERTY_FINDER_API_KEY is set' : 'PROPERTY_FINDER_API_KEY is not set',
      description: 'Whether the key is configured; not whether the connection works',
    },
    {
      name: 'DeepSeek Inference Proxy',
      status: process.env.HUGGINGFACE_API_KEY || process.env.HF_TOKEN ? 'KEY PRESENT' : 'NO KEY',
      value: process.env.HUGGINGFACE_API_KEY ? 'HUGGINGFACE_API_KEY is set' : process.env.HF_TOKEN ? 'HF_TOKEN is set' : 'Neither HUGGINGFACE_API_KEY nor HF_TOKEN is set',
      description: 'Whether an inference key is configured; not whether the endpoint answers',
    },
  ];

  return NextResponse.json({
    success: true,
    rosterSize: agents.length,
    reportingAgents,
    simulatedAgentCount,
    dataSource:
      reportingAgents === 0 ? 'none-reporting' : reportingAgents === agents.length ? 'reported' : 'mixed',
    agents,
    systemNeeds,
    environment: {
      orchestratorUrl,
      orchestratorTokenConfigured: Boolean(process.env.ORCHESTRATOR_TOKEN),
      nodeEnv: process.env.NODE_ENV || 'production',
    },
    // Until 2027-01-02 this carried one sentence written by hand, a confidence
    // of 0.96 and a count of 460 units. Nothing computed them. There is no
    // insight source wired to this route, so the honest answer is null.
    insightsSummary: null,
    timestamp: new Date().toISOString(),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { id, name, status, role, load, model, itemsProcessed, needs, missingSecrets, docLink } = body ?? {};

    if (typeof id !== 'string' || !id.trim()) {
      return NextResponse.json({ success: false, error: 'Agent ID is required' }, { status: 400 });
    }
    // A heartbeat says what the agent's status is. Without it there is nothing
    // to register, and guessing ONLINE here is how a silent agent used to read
    // as active (RULES.md R3, R29).
    if (!AGENT_STATUSES.includes(status)) {
      return NextResponse.json(
        { success: false, error: `status must be one of: ${AGENT_STATUSES.join(', ')}` },
        { status: 400 },
      );
    }
    if (load !== undefined && typeof load !== 'string') {
      return NextResponse.json({ success: false, error: 'load, when given, must be a string' }, { status: 400 });
    }
    if (model !== undefined && typeof model !== 'string') {
      return NextResponse.json({ success: false, error: 'model, when given, must be a string' }, { status: 400 });
    }
    // A count is a whole number of things that happened. A negative one, a
    // fraction or a text cannot be that, and are refused rather than shown.
    if (
      itemsProcessed !== undefined &&
      (typeof itemsProcessed !== 'number' || !Number.isInteger(itemsProcessed) || itemsProcessed < 0)
    ) {
      return NextResponse.json(
        { success: false, error: 'itemsProcessed, when given, must be a whole number of 0 or more' },
        { status: 400 },
      );
    }

    const heartbeatRecord: AgentHeartbeat = {
      id: id.trim(),
      name: typeof name === 'string' && name ? name : id.trim(),
      status,
      role: typeof role === 'string' && role ? role : 'AI Worker Agent',
      ...(typeof load === 'string' && load ? { load } : {}),
      ...(typeof model === 'string' && model.trim() ? { model: model.trim() } : {}),
      ...(typeof itemsProcessed === 'number' ? { itemsProcessed } : {}),
      heartbeat: new Date().toISOString(),
      needs: Array.isArray(needs) ? needs : [],
      missingSecrets: Array.isArray(missingSecrets) ? missingSecrets : [],
      docLink: typeof docLink === 'string' && docLink ? docLink : '/docs/roles.md',
      isSimulated: false,
    };

    liveHeartbeats.set(id, heartbeatRecord);

    return NextResponse.json({
      success: true,
      message: `Heartbeat registered for agent ${id}`,
      agent: heartbeatRecord,
      timestamp: heartbeatRecord.heartbeat,
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: (error as Error).message },
      { status: 500 }
    );
  }
}
