import { NextRequest, NextResponse } from 'next/server';
import { runOpenClawDailyScan } from '../../../../../../../scripts/openclaw-daily-scanner';
import { WHATSAPP_GROUP_REGISTRY } from '../../../../../../../packages/agents/tools/whatsappGroupRegistry';
import { verifyAdminRequest, verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { hostFileUnavailable } from '@/lib/server/host-files';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // 5 min timeout

async function requireAdminOrSecret(req: NextRequest) {
  const secretAuth = await verifyRequest(req);
  if (secretAuth.authenticated && secretAuth.method === 'secret-key') return null;
  const adminAuth = await verifyAdminRequest(req);
  if (adminAuth.authenticated) return null;
  return unauthorizedResponse();
}

/**
 * Everything this route reads and writes lives in packages/whatsapp-shared on
 * the operator's disk: the scan report, the extracted units, the outreach
 * queue. The Worker has no such directory.
 */
const SHARED_DIR = path.resolve(process.cwd(), '..', '..', 'packages', 'whatsapp-shared');
const REPORT_PATH = path.join(SHARED_DIR, 'daily_scan_report.json');

export async function POST(req: NextRequest) {
  const denied = await requireAdminOrSecret(req);
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    // §21 no-fabrication: the scan target is the caller's decision — the
    // old 'Owners August 2026' default silently scanned a group the
    // caller never chose.
    const targetGroup =
      typeof body.targetGroup === 'string' ? body.targetGroup.trim() : '';
    if (!targetGroup) {
      return NextResponse.json(
        {
          success: false,
          error: 'targetGroup is required — refusing to default to an assumed WhatsApp group',
          missing: ['targetGroup'],
        },
        { status: 400 }
      );
    }

    if (!fs.existsSync(SHARED_DIR)) {
      return hostFileUnavailable({
        route: '/api/openclaw/scan-whatsapp-groups',
        reads: 'the OpenClaw scan state in packages/whatsapp-shared',
        path: SHARED_DIR,
        realFix:
          'keep the scan state in the database (or KV) and run the scan from a service that has the WhatsApp session, not from the Worker',
      });
    }

    const summary = await runOpenClawDailyScan(targetGroup);

    return NextResponse.json({
      success: true,
      message: `OpenClaw successfully completed daily scan for ${targetGroup}`,
      summary,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        message: err.message || 'Error executing OpenClaw daily scan',
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  if (!fs.existsSync(SHARED_DIR)) {
    // Without the directory this answered `status: online` with three zeroes —
    // a scan that has never run and a scan that cannot run look identical.
    return hostFileUnavailable({
      route: '/api/openclaw/scan-whatsapp-groups',
      reads: 'the last scan report and the extracted-unit files in packages/whatsapp-shared',
      path: SHARED_DIR,
      realFix:
        'keep the scan report and the extracted units in the database (or KV) so any runtime can read them',
    });
  }

  let lastReport = null;
  if (fs.existsSync(REPORT_PATH)) {
    try {
      lastReport = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf-8'));
    } catch {}
  }

  const extractedPath = path.resolve(
    process.cwd(),
    '..',
    '..',
    'packages',
    'whatsapp-shared',
    'inventory_extracted_units.json'
  );
  let totalExtractedUnits = 0;
  let directOwnersCount = 0;

  if (fs.existsSync(extractedPath)) {
    try {
      const units = JSON.parse(fs.readFileSync(extractedPath, 'utf-8'));
      totalExtractedUnits = units.length;
      directOwnersCount = units.filter(
        (u: any) => u.sourceType === 'owner' || u.isOwner
      ).length;
    } catch {}
  }

  const outreachPath = path.resolve(
    process.cwd(),
    '..',
    '..',
    'packages',
    'whatsapp-shared',
    'pending_owner_outreach.json'
  );
  let pendingOutreachCount = 0;
  if (fs.existsSync(outreachPath)) {
    try {
      const tasks = JSON.parse(fs.readFileSync(outreachPath, 'utf-8'));
      pendingOutreachCount = tasks.length;
    } catch {}
  }

  return NextResponse.json({
    status: 'online',
    agent: 'openclaw',
    // §21 no-fabrication: report the group the last scan ACTUALLY ran
    // against (from the persisted report), not an assumed hard-coded one.
    monitoredGroup: lastReport?.targetGroup ?? null,
    groupId: lastReport
      ? WHATSAPP_GROUP_REGISTRY.find(
          (g) =>
            g.name.toLowerCase() === String(lastReport.targetGroup).toLowerCase() ||
            g.id === lastReport.targetGroup
        )?.id ?? null
      : null,
    totalExtractedUnits,
    directOwnersCount,
    pendingOutreachCount,
    lastReport,
  });
}
