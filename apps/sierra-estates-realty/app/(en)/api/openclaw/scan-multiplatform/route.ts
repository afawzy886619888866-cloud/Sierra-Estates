import { NextRequest, NextResponse } from 'next/server';
import { NotebookLMHarvester, type RawScrapedListing } from '@sierra-estates/agents-core';
import { onlineIntelligence, sharedMemory } from '@sierra-estates/memory-engine';
import { verifyAdminRequest, verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';

export const dynamic = 'force-dynamic';
export const maxDuration = 180; // 3 min timeout

export async function POST(req: NextRequest) {
  const secretAuth = await verifyRequest(req);
  const adminAuth = secretAuth.authenticated && secretAuth.method === 'secret-key'
    ? { authenticated: true }
    : await verifyAdminRequest(req);
  if (!adminAuth.authenticated) return unauthorizedResponse();
  try {
    const body = await req.json().catch(() => ({}));
    const customListings: RawScrapedListing[] = body.listings || [];

    const harvester = new NotebookLMHarvester();

    // 2026-12-20: this returned three invented listings whenever the caller sent
    // no listings of its own, and then harvested them as if they were real. The
    // feed is what the caller supplied; nothing is invented to fill it.
    const sampleMultiPlatformFeed: RawScrapedListing[] = customListings;

    const report = await harvester.processBatch(sampleMultiPlatformFeed);

    // Refresh online market intelligence & website directives
    const marketReport = await onlineIntelligence.refreshMarketIntelligence();
    const websiteEnhancements = await onlineIntelligence.getWebsiteEnhancements();
    const leadVectors = await onlineIntelligence.getLeadGenerationVectors();

    return NextResponse.json({
      success: true,
      message: 'NotebookLM Multi-Platform Harvester completed successfully',
      report: {
        totalProcessed: report.totalProcessed,
        ownerUnitsFoundCount: report.ownerUnitsFound.length,
        goldenDealsCount: report.goldenDeals.length,
        brokerUnitsFiltered: report.brokerUnitsFiltered,
        ownerUnits: report.ownerUnitsFound,
        goldenDeals: report.goldenDeals,
      },
      marketIntelligence: {
        topic: marketReport.topic,
        yieldComparison: marketReport.yieldComparison,
        insightsCount: marketReport.keyInsights.length,
      },
      websiteEnhancementsCount: websiteEnhancements.length,
      leadVectorsCount: leadVectors.length,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        message: err.message || 'Error executing NotebookLM multiplatform scan',
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  try {
    const ownerMemories = await sharedMemory.search('', ['owner_unit']);
    const intelligenceMemories = await sharedMemory.search('', ['intelligence']);

    return NextResponse.json({
      status: 'active',
      engine: 'NotebookLM Multi-Platform Real Estate Harvester',
      supportedPlatforms: ['aqarmap', 'dubizzle', 'facebook_groups', 'whatsapp', 'direct_portal'],
      targetGeography: 'New Cairo (Golden Square, 5th Settlement, Mostakbal City, Beit El Watan)',
      totalHarvestedOwnerUnitsInMemory: ownerMemories.length,
      totalIntelligenceDirectivesInMemory: intelligenceMemories.length,
    });
  } catch (err: any) {
    return NextResponse.json({ status: 'error', error: err.message }, { status: 500 });
  }
}
