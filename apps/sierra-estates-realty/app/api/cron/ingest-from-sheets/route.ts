import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import { createSheets, loadGoogleServiceAccount } from '@/lib/server/google-sheets-rest';
import { insertRecord } from '@sierra-estates/db';
import { buildSierraCodeMetadata } from '@/lib/services/coding-algorithm';
import { WhatsAppParserService } from '@/lib/services/WhatsAppParserService';
import { OrchestratorService } from '@/lib/services/orchestrator';
import { GoogleSheetsSync } from '@/lib/services/sheets-sync';
import { logger } from '@/lib/logger';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import {
  buildCanonicalPayloadFromParsed,
  upsertCanonicalListing,
  type UpsertResult,
} from '@/lib/services/inventory/ingest-bridge';

/**
 * sierra estates — CRON: INGEST FROM GOOGLE SHEETS BUFFER
 *
 * Architecture: WhatsApp Scraper → Google Sheets (raw_messages tab) → this cron → Pipeline
 *
 * The scraper is fully decoupled from the website. It writes rows to Google Sheets.
 * This cron polls for PENDING rows every 5 minutes and processes them.
 *
 * Sheet columns (raw_messages tab):
 *   A: timestamp  |  B: from  |  C: groupName  |  D: body  |  E: hasMedia  |  F: status
 */

const SHEET_TAB = 'raw_messages';
const STATUS_COL_INDEX = 5; // F column (0-based index)
const HEADER_ROWS = 1;       // Row 1 is header

function getSheetsClient(accessToken?: string | null) {
  // 2026-12-20: a caller may hand us a short-lived Google access token instead
  // of a key. GitHub Actions mints it through Workload Identity Federation
  // (the same provider and service account inventory-sync.yml uses) and calls
  // this route with it, so the Worker never needs a service-account key.
  if (accessToken) {
    return createSheets({
      client_email: 'workload-identity-federation',
      private_key: '',
      access_token: accessToken,
    });
  }
  // Env key (raw/base64) first, then the local-dev keyFile fallback — same
  // order as the previous google.auth.GoogleAuth(keyFile) wiring. Returns
  // null when nothing is configured; the caller degrades honestly.
  const credentials = loadGoogleServiceAccount({
    tag: 'CRON:ingest-from-sheets',
    keyFileFallback: './config/service_account.json',
  });
  return credentials ? createSheets(credentials) : null;
}

/** Header GitHub Actions uses to pass the WIF-minted access token. */
const WIF_TOKEN_HEADER = 'x-google-access-token';

function buildListingDocument(rawMessage: string, sender: string, group: string, parsed: any) {
  const isListing = parsed?.isListing === true;

  const metadata = isListing && parsed?.price
    ? buildSierraCodeMetadata({
        compound: parsed.compound,
        locationCode: parsed.compound,
        rooms: parsed.bedrooms,
        furnishingStatus: parsed.finishing || parsed.furnishingStatus,
        price: parsed.price,
        currency: parsed.currency || 'EGP',
        features: parsed.matchingKeywords,
      })
    : null;

  return {
    rawMessage,
    sourceGroup: group,
    sourcePlatform: 'whatsapp' as const,
    senderInfo: sender,
    extractedData: {
      compound: parsed?.compound,
      propertyType: parsed?.type || parsed?.propertyType,
      bedrooms: parsed?.bedrooms,
      price: parsed?.price,
      currency: parsed?.currency || 'EGP',
      area: parsed?.area,
      finishingType: parsed?.finishing || parsed?.finishingType,
      furnishingStatus: metadata?.furnishingStatus || parsed?.furnishingStatus,
      phoneNumber: parsed?.phoneNumber,
      urgencyScore: parsed?.urgencyScore,
      sentiment: parsed?.sentiment,
      matchingKeywords: parsed?.matchingKeywords || [],
      features: metadata?.featureCodes || [],
      sierraCode: parsed?.sierraCode || metadata?.code,
    },
    intelligence: {
      code: parsed?.sierraCode || metadata?.code || '',
      locationCode: metadata?.locationCode || parsed?.compound || '',
      furnishingStatus: metadata?.furnishingStatus || 'U',
      normalizedPrice: metadata?.normalizedPrice || parsed?.price || 0,
      currency: metadata?.currency || 'EGP',
      featureCodes: metadata?.featureCodes || [],
      urgencyScore: parsed?.urgencyScore || 0,
      sentiment: parsed?.sentiment || 'neutral',
      matchingKeywords: parsed?.matchingKeywords || [],
      parserVersion: 'sheets-cron/v1',
      lastUpdatedAt: new Date().toISOString(),
    },
    status: isListing ? 'parsed' : 'new',
    isVerified: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    orchestrationState: {
      stage: isListing ? 'S2' : 'S1',
      status: isListing ? 'completed' : 'pending',
      engineVersion: 'sheets-cron/v1',
      lastTriggeredAt: new Date().toISOString(),
    },
  };
}

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const spreadsheetId = process.env.BROKER_INBOX_SHEET_ID;
  if (!spreadsheetId) {
    return NextResponse.json(
      { error: 'BROKER_INBOX_SHEET_ID is not configured.' },
      { status: 500 }
    );
  }

  const wifToken = req.headers.get(WIF_TOKEN_HEADER);

  if (!wifToken && !process.env.GOOGLE_SERVICE_ACCOUNT_KEY && !fs.existsSync('./config/service_account.json')) {
    // 2026-12-20: this used to answer 200 {skipped:true}. A missing credential
    // is not a quiet morning: the buffer never drains, and a 200 meant the
    // dispatcher recorded a skip and the Automations workflow went green.
    // Measured in the real dispatch log (2026-12-20T12:02:55Z), the morning
    // window reported this job as skipped/"owner-mismatch" while the sheet
    // stayed unread. It is a configuration failure and it now says so.
    logger.error('[CRON:ingest-from-sheets] GOOGLE_SERVICE_ACCOUNT_KEY is not configured — cannot read the sheets buffer.');
    return NextResponse.json(
      {
        success: false,
        error: 'GOOGLE_SERVICE_ACCOUNT_KEY is not configured',
        details: 'The raw_messages buffer cannot be read until a Google service account key is set for the Worker.',
      },
      { status: 503 }
    );
  }

  const results = { processed: 0, skipped: 0, failed: 0 };

  try {
    logger.info('[CRON:ingest-from-sheets] Starting — reading Sheets buffer...');
    const sheets = getSheetsClient(wifToken);
    if (!sheets) {
      // Same rule as above: unreadable credentials are a failure, not a skip.
      logger.error('[CRON:ingest-from-sheets] Google Sheets credentials not configured — cannot read the sheets buffer.');
      return NextResponse.json(
        {
          success: false,
          error: 'Google Sheets credentials not configured',
          details: 'getSheetsClient() could not build a client from the configured service account.',
        },
        { status: 503 },
      );
    }

    // Read all rows from the raw_messages tab
    const readRes = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${SHEET_TAB}!A:F`,
    });

    const rows = readRes.data.values || [];
    const dataRows = rows.slice(HEADER_ROWS); // skip header row

    const pendingRows: Array<{ rowIndex: number; row: string[] }> = [];
    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];
      if (row[STATUS_COL_INDEX] === 'PENDING') {
        pendingRows.push({ rowIndex: i + HEADER_ROWS + 1, row }); // 1-based sheet row number
      }
    }

    logger.info(`[CRON:ingest-from-sheets] Found ${pendingRows.length} PENDING rows`);

    for (const { rowIndex, row } of pendingRows) {
      const [, from, groupName, body] = row;
      const rawMessage = (body || '').trim();

      if (!rawMessage) {
        // Update status to SKIPPED so we don't retry empty rows
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: `${SHEET_TAB}!F${rowIndex}`,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [['SKIPPED']] },
        });
        results.skipped++;
        continue;
      }

      try {
        const parsed = await WhatsAppParserService.parseMessage(rawMessage);

        // ── Canonical inventory (G2 wiring, 2026-10-19) ───────────────────────
        // §21-gated: only complete parsed listings enter canonical inventory;
        // a failure here marks the row FAILED (retried by re-posting the row)
        // instead of silently missing canonical inventory.
        let canonical: UpsertResult | null = null;
        if (parsed?.isListing === true) {
          const payload = buildCanonicalPayloadFromParsed(
            parsed,
            rawMessage,
            `sheets:${groupName || 'unknown'}:${from || 'unknown'}`,
          );
          if (payload) {
            canonical = await upsertCanonicalListing('sheets_sync', payload);
          }
        }

        const listing = buildListingDocument(rawMessage, from || 'Unknown', groupName || 'Unknown', parsed);
        const docRef = await insertRecord<{ id: string }>('broker_listings', listing);

        // Dual-ingest: append to master Sheets log (non-blocking)
        GoogleSheetsSync.appendRow('Leads', {
          id: docRef.id,
          sender: from || 'Unknown',
          group: groupName || 'Unknown',
          isListing: parsed?.isListing ? 'YES' : 'NO',
          content: rawMessage,
          date: new Date().toISOString(),
        }).catch((e: any) => logger.warn('[CRON:ingest-from-sheets] Sheets dual-ingest failed', e));

        // Trigger orchestration pipeline (non-blocking)
        OrchestratorService.runPipeline(docRef.id, 'brokerListings')
          .then(() => logger.info(`[CRON:ingest-from-sheets] Pipeline triggered for ${docRef.id}`))
          .catch((err: any) => logger.error(`[CRON:ingest-from-sheets] Pipeline error for ${docRef.id}`, err));

        // Mark row as PROCESSED
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: `${SHEET_TAB}!F${rowIndex}`,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [['PROCESSED']] },
        });

        results.processed++;
        logger.info(
          `[CRON:ingest-from-sheets] ✅ Row ${rowIndex} → ${docRef.id}` +
            (canonical ? ` (canonical ${canonical.action}: ${canonical.fingerprint})` : ''),
        );
      } catch (rowErr: any) {
        logger.error(`[CRON:ingest-from-sheets] ❌ Row ${rowIndex} failed:`, rowErr.message);

        // Mark row as FAILED so it's not retried indefinitely
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: `${SHEET_TAB}!F${rowIndex}`,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [['FAILED']] },
        }).catch((sheetErr) => logger.error(`[CRON:ingest-from-sheets] Failed to mark row ${rowIndex} as FAILED:`, sheetErr));

        results.failed++;
      }
    }

    // Log to the activity feed if anything was processed
    if (results.processed > 0) {
      await insertRecord('activities', {
        type: 'sheets_ingest_completed',
        actorId: 'system',
        actorName: 'Sheets Ingest Cron',
        description: `Sheets buffer: **${results.processed} messages** ingested, **${results.failed}** failed.`,
        text: `Sheets buffer: **${results.processed} messages** ingested, **${results.failed}** failed.`,
        color: 'var(--green-light)',
        createdAt: new Date().toISOString(),
      });
    }

    logger.info(`[CRON:ingest-from-sheets] Done — processed: ${results.processed}, skipped: ${results.skipped}, failed: ${results.failed}`);

    // A row that could not be ingested is a failed run, not a successful one
    // with a number in it: the caller (the Sheets Ingest workflow) treats a
    // non-2xx as red, and a buffer that half-drained needs somebody to look.
    return NextResponse.json({
      success: results.failed === 0,
      results,
      timestamp: new Date().toISOString(),
    }, { status: results.failed === 0 ? 200 : 500 });
  } catch (error: any) {
    logger.error('[CRON:ingest-from-sheets] Fatal error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
