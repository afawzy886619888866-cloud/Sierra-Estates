import { NextRequest, NextResponse } from 'next/server';
import {
  VipConciergeEngine,
  VipInvestorProfile,
  VipNegotiationSummary,
} from '@sierra-estates/agents-core';
import { requireStaffOrServiceKey } from '@/lib/server/route-guard';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { SiteConfig } from '@/lib/config';

export async function GET(req: NextRequest) {
  const __auth = await verifyRequest(req as import('next/server').NextRequest);
  if (!__auth.authenticated) return unauthorizedResponse();
  try {

  const denied = await requireStaffOrServiceKey(req);
  if (denied) return denied;
    const profile: VipInvestorProfile = {
      investorId: 'vip_inv_8892',
      fullName: 'Eng. Tamer Hegazy',
      tier: 'tier_1_ultra_hnw',
      totalPortfolioValueEGP: 145000000,
      assignedCloser: 'Sierra VIP Advisory Desk',
      conciergeWhatsAppChannel: `${SiteConfig.contact.whatsappE164}`,
    };

    const negotiations: VipNegotiationSummary[] = [
      {
        dealId: 'deal_miv_142',
        compoundName: 'Mivida',
        unitType: 'Standalone Villa',
        askingPriceEGP: 38000000,
        currentOfferEGP: 35000000,
        status: 'contract_pending',
        lastActivityTime: new Date().toISOString(),
      },
      {
        dealId: 'deal_hp_88',
        compoundName: 'Hyde Park',
        unitType: 'Twin House',
        askingPriceEGP: 22000000,
        currentOfferEGP: 20500000,
        status: 'seller_countered',
        lastActivityTime: new Date().toISOString(),
      },
    ];

    const dashboard = VipConciergeEngine.buildDashboardState(profile, negotiations);

    return NextResponse.json({
      success: true,
      dashboard,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: (error as Error).message },
      { status: 500 }
    );
  }
}
