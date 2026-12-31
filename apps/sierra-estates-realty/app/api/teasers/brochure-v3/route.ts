import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { generateMasterBrochureV3 } from '@/lib/creative/master-brochure-v3';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  template: z.enum(['light', 'dark', 'vip']).default('light'),
  uploadToR2: z.boolean().default(false),
  dryRun: z.boolean().default(true),
  unit: z.object({
    code: z.string().min(2),
    compound: z.string().min(1),
    propertyType: z.string().min(1),
    dealType: z.enum(['sale', 'resale', 'rent']),
    priceEgp: z.number().nonnegative(),
    areaSqm: z.number().positive(),
    bedrooms: z.number().nonnegative(),
    bathrooms: z.number().nonnegative().optional(),
    finishing: z.string().optional(),
    floor: z.string().optional(),
    photoUrls: z.array(z.string()).default([]),
    description: z.string().optional(),
  }),
});

export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'Invalid brochure payload', details: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const result = await generateMasterBrochureV3(parsed.data.unit, {
      template: parsed.data.template,
      dryRun: parsed.data.dryRun,
      uploadToR2: parsed.data.uploadToR2,
    });
    return NextResponse.json({ ok: true, brochure: result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Brochure generation failed' },
      { status: 500 },
    );
  }
}
