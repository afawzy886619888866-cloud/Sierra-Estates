import { NextRequest, NextResponse } from 'next/server';
import { NotebookLMEngine, SourceDocument } from '@sierra-estates/agents-core';
import { logger } from '@/lib/logger';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { listRecords } from '@sierra-estates/db';
import { roleHasPermission, type Role } from '@/lib/types';
import { sendInformationBankQuestionEmail } from '@/lib/services/email-alert-service';

export const maxDuration = 60; // 60 seconds for deep audio overview synthesis

async function loadInformationBankCorpus(): Promise<SourceDocument[]> {
  const [notes, listings] = await Promise.all([
    listRecords<{
      id: string;
      title: string;
      content: string;
      tags?: string[];
      metadata?: Record<string, unknown>;
      lastModified?: string;
    }>('knowledge_base', { limit: 200 }),
    listRecords<{
      id: string;
      code?: string;
      title?: string;
      compound?: string;
      locationArea?: string;
      dealType?: string;
      propertyType?: string;
      price?: number;
      areaSqm?: number;
      bedrooms?: number;
      bathrooms?: number;
      finishing?: string;
      status?: string;
    }>('listings', {
      where: [
        { column: 'status', op: 'in', value: ['active', 'available'] },
        { column: 'publish_status', op: 'eq', value: 'PUBLISHABLE' },
      ],
      limit: 250,
      orderBy: { column: 'updatedAt', ascending: false },
    }),
  ]);

  const noteSources: SourceDocument[] = notes.map((note) => ({
    id: note.id,
    title: note.title,
    type: 'text',
    content: note.content,
    metadata: {
      tags: note.tags ?? [],
      lastModified: note.lastModified,
      ...(note.metadata ?? {}),
    },
  }));

  if (listings.length === 0) return noteSources;

  const listingContent = listings.map((listing) => [
    `Listing ${listing.code || listing.id}: ${listing.title || listing.propertyType || 'Property'}`,
    listing.compound ? `Compound: ${listing.compound}` : '',
    listing.locationArea ? `Area: ${listing.locationArea}` : '',
    listing.dealType ? `Deal: ${listing.dealType}` : '',
    listing.propertyType ? `Type: ${listing.propertyType}` : '',
    typeof listing.price === 'number' ? `Price: ${listing.price} EGP` : '',
    typeof listing.areaSqm === 'number' ? `Area: ${listing.areaSqm} sqm` : '',
    typeof listing.bedrooms === 'number' ? `Bedrooms: ${listing.bedrooms}` : '',
    typeof listing.bathrooms === 'number' ? `Bathrooms: ${listing.bathrooms}` : '',
    listing.finishing ? `Finishing: ${listing.finishing}` : '',
  ].filter(Boolean).join('\n')).join('\n\n');

  return [
    ...noteSources,
    {
      id: 'live-listings-catalog',
      title: 'Live Sierra Estates Active Listings',
      type: 'excel',
      content: listingContent,
      metadata: {
        source: 'supabase:listings',
        recordCount: listings.length,
      },
    },
  ];
}

export async function POST(req: NextRequest) {
  const __auth = await verifyAdminRequest(req);
  if (!__auth.authenticated) return unauthorizedResponse();
  if (
    !__auth.role ||
    !roleHasPermission(__auth.role as Role, 'campaigns:read')
  ) {
    return NextResponse.json(
      { success: false, error: 'The Information Bank is not enabled for this account.' },
      { status: 403 },
    );
  }
  try {
    const body = await req.json();
    const { action = 'query', query, focusTopic, language = 'ar' } = body;

    const apiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY || '';
    const engine = new NotebookLMEngine(apiKey);

    if (action === 'corpus') {
      const corpus = await loadInformationBankCorpus();
      return NextResponse.json({
        success: true,
        sources: corpus,
        sourceCount: corpus.length,
      });
    }

    if (action === 'query') {
      if (!query || typeof query !== 'string') {
        return NextResponse.json({ error: 'Query is required for grounded Q&A' }, { status: 400 });
      }

      const activeSources = await loadInformationBankCorpus();
      const result = await engine.queryGroundedSources(activeSources, query, language);
      const citations = Array.isArray(result.citations) ? result.citations : [];
      const parsedGroundingScore = Number(result.groundingScore);
      const groundingScore = Number.isFinite(parsedGroundingScore)
        ? Math.max(0, Math.min(1, parsedGroundingScore))
        : 0;
      const insufficientEvidence = groundingScore < 0.45 || citations.length === 0;

      let escalation: { attempted: boolean; delivered: boolean } | undefined;
      if (insufficientEvidence) {
        const delivered = await sendInformationBankQuestionEmail({
          question: query,
          language: language === 'ar' ? 'ar' : 'en',
          askedBy: __auth.email,
          groundingScore,
        });
        escalation = { attempted: true, delivered };
      }

      return NextResponse.json({
        success: true,
        data: {
          ...result,
          citations,
          groundingScore,
          insufficientEvidence,
          escalation,
        },
      });
    }

    if (action === 'audio-overview') {
      const activeSources = await loadInformationBankCorpus();
      const result = await engine.generateAudioOverview(activeSources, focusTopic, language);
      return NextResponse.json({
        success: true,
        data: result,
      });
    }

    if (action === 'study-guide') {
      const activeSources = await loadInformationBankCorpus();
      const result = await engine.generateStudyGuide(activeSources, language);
      return NextResponse.json({
        success: true,
        data: result,
      });
    }

    return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 });
  } catch (error: any) {
    logger.error('❌ [NotebookLM API Error]:', error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'NotebookLM Processing Error',
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();
  if (!auth.role || !roleHasPermission(auth.role as Role, 'campaigns:read')) {
    return NextResponse.json(
      { success: false, error: 'The Information Bank is not enabled for this account.' },
      { status: 403 },
    );
  }
  const corpus = await loadInformationBankCorpus();
  return NextResponse.json({
    name: 'Sierra Estates Google NotebookLM Studio API',
    status: 'online',
    defaultSourcesCount: corpus.length,
    features: ['Grounded Q&A with Direct Citations', 'Audio Overview Podcast Script Generator', 'Executive Study Guide Synthesis'],
  });
}
