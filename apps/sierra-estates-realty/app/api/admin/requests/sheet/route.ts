import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import {
  getRequestsSpreadsheetRows,
  syncRequestToSheet,
  loadLocalRequestsMirror,
  saveLocalRequestsMirror,
} from '@/lib/services/RequestSheetSyncService';
import {
  getCareersSpreadsheetRows,
  syncCareerToSheet,
  loadLocalCareersMirror,
  saveLocalCareersMirror,
} from '@/lib/services/CareerSheetSyncService';
import {
  getSheetSyncStatus,
  probeSheetLane,
  sheetSpreadsheetUrl,
  type SheetSyncLane,
} from '@/lib/server/sheet-sync-status';
import { logger } from '@/lib/logger';

const LANE_FOR_TAB: Record<'requests' | 'careers', SheetSyncLane> = {
  requests: 'client_requests',
  careers: 'careers_applicants',
};

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await verifyAdminRequest(request);
  if (!auth.authenticated) return unauthorizedResponse();

  try {
    const tab = request.nextUrl.searchParams.get('tab') === 'careers' ? 'careers' : 'requests';
    const lane = LANE_FOR_TAB[tab];

    // The real spreadsheet link, or null when the writer is not configured.
    // Never the Google sample sheet that used to be returned here.
    const sheetUrl = sheetSpreadsheetUrl();
    const sync = await getSheetSyncStatus(lane);

    if (tab === 'careers') {
      const careerRows = await getCareersSpreadsheetRows();
      const stats = {
        total: careerRows.length,
        salesCount: careerRows.filter((r) => r.role === 'sales').length,
        adminCount: careerRows.filter((r) => r.role === 'admin').length,
        withVehicle: careerRows.filter((r) => r.hasVehicle).length,
        withCv: careerRows.filter((r) => Boolean(r.cvUrl)).length,
        newCount: careerRows.filter((r) => r.status === 'new' || r.status === 'pending_review').length,
        reviewedCount: careerRows.filter((r) => r.status === 'reviewed').length,
        hiredCount: careerRows.filter((r) => r.status === 'hired').length,
      };

      return NextResponse.json({
        ok: true,
        tab: 'careers',
        rows: careerRows,
        stats,
        sheetUrl,
        sheetTab: sync.tab,
        sync,
        updatedAt: new Date().toISOString(),
      });
    }

    const rows = await getRequestsSpreadsheetRows();
    const stats = {
      total: rows.length,
      buyerDemands: rows.filter((r) => r.type === 'buyer_demand').length,
      viewingRequests: rows.filter((r) => r.type === 'viewing_request').length,
      campaigns: rows.filter((r) => Boolean(r.campaign || r.voucherCode)).length,
      newCount: rows.filter((r) => r.status === 'new').length,
      contactedCount: rows.filter((r) => r.status === 'contacted').length,
      scheduledCount: rows.filter((r) => r.status === 'viewing_scheduled').length,
    };

    return NextResponse.json({
      ok: true,
      tab: 'requests',
      rows,
      stats,
      sheetUrl,
      sheetTab: sync.tab,
      sync,
      updatedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    logger.error('[API_REQUESTS_SHEET] GET Error:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'Failed to load spreadsheet' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await verifyAdminRequest(request);
  if (!auth.authenticated) return unauthorizedResponse();

  try {
    const body = await request.json();
    const { action, tab = 'requests', id, status, requestData, careerData } = body;

    if (action === 'update_status' && id && status) {
      if (tab === 'careers') {
        const rows = loadLocalCareersMirror();
        const target = rows.find((r) => r.id === id);
        if (target) {
          target.status = status;
          saveLocalCareersMirror(rows);
        }
        return NextResponse.json({ ok: true, message: `Career status updated to ${status}` });
      } else {
        const rows = loadLocalRequestsMirror();
        const target = rows.find((r) => r.id === id);
        if (target) {
          target.status = status;
          saveLocalRequestsMirror(rows);
        }
        return NextResponse.json({ ok: true, message: `Request status updated to ${status}` });
      }
    }

    if (action === 'sync_sheet') {
      const tabKey: 'requests' | 'careers' = tab === 'careers' ? 'careers' : 'requests';
      const lane = LANE_FOR_TAB[tabKey];

      let attempted = 0;
      let synced = 0;
      const failures: { id: string; error: string }[] = [];

      if (tabKey === 'careers') {
        const batch = (await getCareersSpreadsheetRows()).slice(0, 30);
        attempted = batch.length;
        for (const row of batch) {
          const result = await syncCareerToSheet(row);
          if (result.ok) synced += 1;
          else failures.push({ id: row.id, error: result.error ?? 'unknown error' });
        }
      } else {
        const batch = (await getRequestsSpreadsheetRows()).slice(0, 30);
        attempted = batch.length;
        for (const row of batch) {
          const result = await syncRequestToSheet(row);
          if (result.ok) synced += 1;
          else failures.push({ id: row.id, error: result.error ?? 'unknown error' });
        }
      }

      // `ok` means the sheet actually took every row. The old code counted
      // attempts, so a totally disconnected sheet still reported success.
      return NextResponse.json({
        ok: failures.length === 0,
        tab: tabKey,
        lane,
        attempted,
        synced,
        failed: failures.length,
        failures: failures.slice(0, 5),
        sync: await getSheetSyncStatus(lane),
      });
    }

    if (action === 'test_sheet') {
      const tabKey: 'requests' | 'careers' = tab === 'careers' ? 'careers' : 'requests';
      const lane = LANE_FOR_TAB[tabKey];
      const probe = await probeSheetLane(lane);
      return NextResponse.json({
        ok: probe.ok,
        tab: tabKey,
        lane,
        probe,
        sync: await getSheetSyncStatus(lane),
      });
    }

    if (action === 'add' && requestData) {
      const result = await syncRequestToSheet(requestData);
      return NextResponse.json({ ok: result.ok, result, error: result.error });
    }

    if (action === 'add_career' && careerData) {
      const result = await syncCareerToSheet(careerData);
      return NextResponse.json({ ok: result.ok, result, error: result.error });
    }

    return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 });
  } catch (error: any) {
    logger.error('[API_REQUESTS_SHEET] POST Error:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'Failed to process spreadsheet request' },
      { status: 500 }
    );
  }
}
