#!/usr/bin/env node
'use strict';
/**
 * Sierra Estates · WhatsApp station scraper, one tick.
 * File: infra/aws/whatsapp-station/scraper/tick.cjs
 *
 *   node tick.cjs --loop              run forever, one tick every SCRAPER_INTERVAL_SECONDS
 *   node tick.cjs --once              one tick, then exit (exit 1 on a real failure)
 *   node tick.cjs --once --dry-run    classify and print, write nothing anywhere
 *   node tick.cjs --explain           print what it would talk to, then exit
 *
 * A tick: read new WhatsApp units from Supabase, append them to the sheet's
 * staging tab, promote the ones that pass the five checks when
 * SHEET_PROMOTE_MODE=auto. It never sends a WhatsApp message.
 */

const path = require('node:path');
const sheetSync = require('./lib/sheet-sync.cjs');
const supabase = require('./lib/supabase.cjs');
const state = require('./lib/state.cjs');

const LIB_DIR = process.env.STATION_LIB_DIR || path.resolve(__dirname, '..', '..', '..', '..', 'workflows', 'lib');

function log(event, extra = {}) {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...extra });
  process.stdout.write(`${line}\n`);
}

function envInt(name, fallback) {
  const n = parseInt(String(process.env[name] || ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function loadSheetClient() {
  const google = require(path.join(LIB_DIR, 'google-sheets.js'));
  google.loadWorkflowEnv(path.resolve(LIB_DIR, '..'));
  const creds = google.resolveGoogleCredentials();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID || google.resolveSpreadsheetId();
  if (!creds) return { sheets: null, spreadsheetId, reason: 'no service account credentials' };
  if (!spreadsheetId) return { sheets: null, spreadsheetId, reason: 'no GOOGLE_SHEET_ID' };
  return { sheets: google.createSheetsClient(), spreadsheetId, reason: null };
}

async function runOnce({ dryRun = false } = {}) {
  const current = state.readState();
  const lookbackDays = envInt('SCRAPER_LOOKBACK_DAYS', 90);
  const maxRows = envInt('SHEET_MAX_ROWS_PER_RUN', 200);
  const pageSize = envInt('SCRAPER_PAGE_SIZE', 200);
  const promoteMode = String(process.env.SHEET_PROMOTE_MODE || 'off').toLowerCase();
  const inboxTab = process.env.SHEET_INBOX_TAB || 'WhatsApp_Inbox';
  const masterTab = process.env.SHEET_MASTER_TAB || 'Master_Inventory';
  const sourceFilter = process.env.LISTINGS_SYNC_SOURCE_FILTER || 'like.whatsapp*';

  const since = current.sheetSyncedThrough || new Date(Date.now() - lookbackDays * 86400000).toISOString();

  let rows;
  try {
    rows = await supabase.fetchListings({ since, sourceFilter, maxRows, pageSize });
  } catch (err) {
    log('supabase_error', { message: err.message, code: err.code || null });
    state.writeState({ lastStatus: 'error', lastError: `supabase: ${err.message}` });
    return { ok: false };
  }

  if (!rows.length) {
    log('nothing_new', { since });
    state.writeState({ lastStatus: 'ok', lastRowsRead: 0, lastRowsWritten: 0, lastError: null });
    return { ok: true, read: 0, written: 0 };
  }

  const { sheets, spreadsheetId, reason } = loadSheetClient();
  if (!sheets && !dryRun) {
    // Expected until the Google key lands: Supabase keeps collecting, the sheet
    // waits, and the watermark does not move, so the first keyed run backfills.
    log('sheet_blocked', { reason, pendingRows: rows.length, since });
    state.writeState({ lastStatus: 'no_credentials', lastRowsRead: rows.length, lastRowsWritten: 0, lastError: reason });
    return { ok: true, read: rows.length, written: 0, blocked: reason };
  }

  let inboxState = { hashes: new Map(), count: 0 };
  if (!dryRun) {
    try {
      await sheetSync.ensureTab(sheets, spreadsheetId, inboxTab);
      inboxState = await sheetSync.readInboxState(sheets, spreadsheetId, inboxTab);
    } catch (err) {
      log('sheet_read_error', { message: err.message, tab: inboxTab });
      state.writeState({ lastStatus: 'error', lastError: `sheet read: ${err.message}` });
      return { ok: false };
    }
  }

  // A dry run classifies without needing the sheet at all: it is the mode used
  // to check the query and the checks before the Google key exists.

  const ctx = { hashes: inboxState.hashes, now: Date.now(), lookbackDays };
  const inboxRows = [];
  const eligible = [];
  const promotable = [];

  for (const { row, cls } of sheetSync.classifyBatch(rows, ctx)) {
    const status = cls.promote
      ? (promoteMode === 'auto' ? 'promoted' : 'eligible')
      : 'review';
    inboxRows.push(sheetSync.buildInboxRow(row, cls, status));
    if (cls.promote) eligible.push({ row, cls });
    if (cls.promote && promoteMode === 'auto') promotable.push({ row, cls });
  }

  if (dryRun) {
    log('dry_run', {
      read: rows.length,
      eligible: eligible.length,
      wouldPromote: promotable.length,
      sheetReady: Boolean(sheets),
      inboxTab,
      masterTab,
      promoteMode,
      statuses: inboxRows.reduce((acc, r) => {
        const s = r[sheetSync.INBOX_HEADERS.indexOf('Status')];
        acc[s] = (acc[s] || 0) + 1;
        return acc;
      }, {}),
    });
    return { ok: true, read: rows.length, written: 0, eligible: eligible.length };
  }

  try {
    await sheetSync.appendRows(sheets, spreadsheetId, inboxTab, inboxRows);
  } catch (err) {
    log('sheet_append_error', { message: err.message, tab: inboxTab });
    state.writeState({ lastStatus: 'error', lastError: `sheet append: ${err.message}` });
    return { ok: false };
  }

  let promoted = 0;
  if (promotable.length) {
    try {
      const headers = await sheetSync.readMasterHeaders(sheets, spreadsheetId, masterTab);
      let nextNo = await sheetSync.nextMasterNumber(sheets, spreadsheetId, masterTab);
      const masterRows = promotable.map(({ row, cls }) => sheetSync.mapMasterRow(headers, row, cls, nextNo++));
      await sheetSync.appendRows(sheets, spreadsheetId, masterTab, masterRows);
      promoted = masterRows.length;
    } catch (err) {
      // The inbox write already succeeded, so the watermark still moves: the
      // staging tab is the record, and the promotion failure is reported.
      log('master_append_error', { message: err.message, tab: masterTab, wouldPromote: promotable.length });
      state.writeState({ lastStatus: 'partial', lastError: `master append: ${err.message}` });
    }
  }

  const newest = rows.reduce((max, r) => (r.created_at && r.created_at > max ? r.created_at : max), since);
  state.writeState({
    lastStatus: 'ok',
    lastRowsRead: rows.length,
    lastRowsWritten: inboxRows.length,
    lastPromoted: promoted,
    lastError: null,
    sheetSyncedThrough: newest,
    inboxTab,
    masterTab,
    promoteMode,
  });

  log('tick_ok', { read: rows.length, inboxWritten: inboxRows.length, promoted, since, through: newest, promoteMode });
  return { ok: true, read: rows.length, written: inboxRows.length, promoted };
}

function explain() {
  const lookbackDays = envInt('SCRAPER_LOOKBACK_DAYS', 90);
  const current = state.readState();
  const since = current.sheetSyncedThrough || new Date(Date.now() - lookbackDays * 86400000).toISOString();
  const { spreadsheetId, reason } = loadSheetClient();
  const url = supabase.buildListingsUrl({
    since,
    offset: 0,
    limit: 1,
    sourceFilter: process.env.LISTINGS_SYNC_SOURCE_FILTER || 'like.whatsapp*',
  });
  const masked = url.replace(/https:\/\/([^./]+)\.supabase\.co/, 'https://$1.supabase.co');
  log('explain', {
    source: masked,
    since,
    spreadsheet: spreadsheetId ? `${spreadsheetId.slice(0, 6)}…${spreadsheetId.slice(-4)}` : '(none)',
    sheetReady: Boolean(spreadsheetId) && !reason,
    sheetBlockedReason: reason,
    inboxTab: process.env.SHEET_INBOX_TAB || 'WhatsApp_Inbox',
    masterTab: process.env.SHEET_MASTER_TAB || 'Master_Inventory',
    promoteMode: String(process.env.SHEET_PROMOTE_MODE || 'off').toLowerCase(),
    intervalSeconds: envInt('SCRAPER_INTERVAL_SECONDS', 300),
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--explain')) return explain();

  const dryRun = args.includes('--dry-run');
  if (!args.includes('--loop')) {
    const result = await runOnce({ dryRun });
    process.exit(result.ok ? 0 : 1);
  }

  const intervalSeconds = envInt('SCRAPER_INTERVAL_SECONDS', 300);
  log('loop_start', { intervalSeconds, dryRun });
  for (;;) {
    await runOnce({ dryRun });
    await new Promise((resolve) => setTimeout(resolve, intervalSeconds * 1000));
  }
}

if (require.main === module) {
  main().catch((err) => {
    log('fatal', { message: err.message });
    process.exit(1);
  });
}

module.exports = { runOnce, explain };
