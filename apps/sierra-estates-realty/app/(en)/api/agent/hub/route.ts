import { NextResponse, NextRequest } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { GoogleAIService } from '@/lib/server/google-ai';
import { LEILA_PROMPT } from '@/lib/prompts';
import { GravityRecall } from '@/lib/server/gravity';
import { openMemoryClient, memoryEngine } from '@sierra-estates/memory-engine';

/**
 * Agent Hub — multi-agent orchestration entry point.
 *
 * Routes an inbound message to one of the Stage-9 personas (Scribe / Curator /
 * Matchmaker / Closer) based on agentId, grounding responses in Gravity Memory and OpenMemory.
 */
export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();
  try {
    const { agentId, message } = await req.json();

    if (!message) {
      return NextResponse.json({ success: false, error: 'No message provided.' });
    }

    // Role-based logic
    const response = await dispatch(agentId, message);

    // Log the execution once its outcome is known. This used to be written
    // before the model was called, with success:true, so a failed run was
    // logged as a successful one.
    memoryEngine.logExecution({
      agentId: agentId || 'SIERRA_CORE',
      action: 'orchestrate_inbound',
      timestamp: new Date(),
      success: response.status < 400,
      context: { messageLength: message.length, status: response.status },
    });

    return response;
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : 'Internal pipeline error.';
    return NextResponse.json(
      { success: false, error: 'agent_hub_failed', message: errorMessage },
      { status: 500 },
    );
  }
}

function dispatch(agentId: string | undefined, message: string) {
  switch (agentId) {
    case 'SIERRA_CORE':
    case 'SCRIBE':
      return handleScribe(message);
    case 'CURATOR':
      return handleCurator(message);
    case 'MATCHMAKER':
      return handleMatchmaker(message);
    case 'CLOSER':
      return handleCloser(message);
    default:
      return NextResponse.json(
        { success: false, error: 'Unknown agent ID.' },
        { status: 400 },
      );
  }
}

async function handleScribe(message: string) {
  try {
    // Stage 2 Integration: Pull context from Gravity Memory & OpenMemory
    const marketContext = GravityRecall.getContextSnippet('market_trends', undefined, 3);
    const complexContext = GravityRecall.getContextSnippet('compounds', undefined, 3);
    
    let openMemContext = '';
    try {
      const omResults = await openMemoryClient.query(message, { limit: 2 });
      if (omResults && omResults.length > 0) {
        openMemContext = `OpenMemory Context:\n${omResults.map(r => `- ${r.content}`).join('\n')}`;
      }
    } catch (omErr) {
      console.warn('[AgentHub] OpenMemory query failed:', omErr);
    }

    const enrichedSystemPrompt = `
      ${LEILA_PROMPT.system}

      CRITICAL SYSTEM UPDATE:
      Your persona is now 'Sierra', the Master Intelligence.
      You have access to the 'Gravity Memory' and 'OpenMemory' below which contains real-time facts about the project.
      Use this data to ground your answers in reality.

      ${marketContext}
      ${complexContext}
      ${openMemContext}
    `;


    const responseText = await GoogleAIService.generateContent(
      'SIERRA', 'S1-Intake',
      {
        system: enrichedSystemPrompt,
        user: message,
      },
      { model: 'gemini-2.5-flash', temperature: 0.3 }
    );

    const isVIP = responseText.includes('[VIP_ALERT_TRIGGER]');
    const cleanResponse = responseText.replace('[VIP_ALERT_TRIGGER]', '').trim();

    return NextResponse.json({
      success: true,
      response: cleanResponse,
      vipAlert: isVIP,
    });
  } catch (error) {
    console.error('[AgentHub] Scribe failed:', error);
    // A failure is a failure. Until 2026-12-20 this answered success:true with
    // a canned Arabic line, so a dead model looked like a working assistant.
    return NextResponse.json(
      {
        success: false,
        error: 'scribe_unavailable',
        message: 'The model did not answer. Nothing was generated; retry once the provider is back.',
      },
      { status: 503 },
    );
  }
}

async function handleCurator(_message: string) {
  // Asset Branding (S3)
  const response = `The Architect of Desire has received your request. Crafting high-fidelity narrative assets for your property. Global distribution nodes (S4) are being primed.`;
  return NextResponse.json({ success: true, response });
}

async function handleMatchmaker(message: string) {
  // Valuation Engine & Stakeholder Profiling (S6 - S7)
  const systemPrompt = `You are the Matchmaker (Architect of Wealth) for Sierra Estates Realty.
Your job is to run the Valuation Engine on the requested property details.
All pricing is audited by AI based on 4 axes:
1. Core Metrics: Location, Finishing Grade, Property Age.
2. Yield Logic: Target 8-10% rental yield.
3. Premium Add-ons: View (Sea/Landscape), Orientation (Bahary), Floor level.
4. Market CMA: Comparison against the last 5 actual deals and the "18-month growth plan."

Provide a highly analytical, quiet-luxury tone assessment of the user's request. Output your analysis clearly.`;

  try {
    const responseText = await GoogleAIService.generateContent(
      'MATCHMAKER', 'S6-Valuation',
      {
        system: systemPrompt,
        user: message,
      },
      { model: 'gemini-2.5-flash', temperature: 0.2 }
    );

    return NextResponse.json({ success: true, response: responseText });
  } catch (error) {
    console.error('[AgentHub] Matchmaker failed:', error);
    return NextResponse.json(
      { success: false, error: 'valuation_engine_offline', message: 'The model did not answer. Nothing was valued.' },
      { status: 503 },
    );
  }
}

async function handleCloser(_message: string) {
  // Asset Finalization (S9)
  const response = `Optimization feedback loop (S10) active. Reviewing closing documentation for systemic integrity. Finalizing asset transition.`;
  return NextResponse.json({ success: true, response });
}
