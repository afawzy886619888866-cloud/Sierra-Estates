'use strict';
/**
 * End-to-end: run the real scraper entry point against a local stand-in for
 * Supabase and a fake Google Sheets client. Nothing leaves the machine.
 *
 *   node --test scraper/__tests__/
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');

const stationDir = path.resolve(__dirname, '..', '..');
const fixture = JSON.parse(fs.readFileSync(path.join(stationDir, 'fixtures', 'listings.sample.json'), 'utf8'));

function withStubSupabase(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const body = handler(req);
      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify(body));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function closeStub(server) {
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  server.close();
  server.unref();
}

/**
 * Spawn the real entry point asynchronously: the stub server lives in this
 * process, so a synchronous spawn would deadlock the event loop that has to
 * answer the child's request.
 */
function runTick(args, env) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-state-'));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(stationDir, 'scraper', 'tick.cjs'), ...args], {
      env: { PATH: process.env.PATH, SCRAPER_STATE_DIR: stateDir, ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
    child.on('close', (status) => {
      clearTimeout(timer);
      const events = stdout
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try { return JSON.parse(line); } catch { return { event: 'unparsed', line }; }
        });
      resolve({ result: { status, stdout, stderr }, events, stateDir, last: events[events.length - 1] });
    });
  });
}

test('a dry run against the fixture reads 6 units and finds exactly 1 promotable', async () => {
  const { server, port } = await withStubSupabase(() => fixture);
  try {
    const { result, last } = await runTick(['--once', '--dry-run'], {
      SUPABASE_URL: `http://127.0.0.1:${port}`,
      SUPABASE_SERVICE_ROLE_KEY: 'test-key',
      SCRAPER_LOOKBACK_DAYS: '90',
    });
    assert.strictEqual(result.status, 0, `exit 0 (stderr: ${result.stderr})`);
    assert.strictEqual(last.event, 'dry_run');
    assert.strictEqual(last.read, 6);
    assert.strictEqual(last.eligible, 1, 'one unit passes all five checks');
    assert.strictEqual(last.wouldPromote, 0, 'promotion is off by default');
    assert.deepStrictEqual(last.statuses, { eligible: 1, review: 5 });
    assert.strictEqual(last.sheetReady, false, 'no Google key configured yet, and that is fine for a dry run');
  } finally {
    closeStub(server);
  }
});

test('without a Google key the tick reports the sheet as blocked and does not advance the watermark', async () => {
  const { server, port } = await withStubSupabase(() => fixture);
  try {
    const { result, last, stateDir } = await runTick(['--once'], {
      SUPABASE_URL: `http://127.0.0.1:${port}`,
      SUPABASE_SERVICE_ROLE_KEY: 'test-key',
    });
    assert.strictEqual(result.status, 0, 'a missing Google key is not a crash');
    assert.strictEqual(last.event, 'sheet_blocked');
    assert.strictEqual(last.pendingRows, 6);
    const state = JSON.parse(fs.readFileSync(path.join(stateDir, 'state.json'), 'utf8'));
    assert.strictEqual(state.lastStatus, 'no_credentials');
    assert.strictEqual(state.sheetSyncedThrough, undefined, 'the backfill must still be possible later');

    const health = spawnSync(process.execPath, [path.join(stationDir, 'scraper', 'healthcheck.cjs')], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, SCRAPER_STATE_DIR: stateDir },
    });
    assert.strictEqual(health.status, 0, 'blocked on the sheet is a healthy container');
    assert.match(health.stdout, /no_credentials/);
  } finally {
    closeStub(server);
  }
});

test('a stale loop fails the healthcheck', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-stale-'));
  fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({
    lastRunAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    lastStatus: 'ok',
  }));
  const health = spawnSync(process.execPath, [path.join(stationDir, 'scraper', 'healthcheck.cjs')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, SCRAPER_STATE_DIR: stateDir },
  });
  assert.strictEqual(health.status, 1);
  assert.match(health.stdout, /stale/);
});

test('a failed tick fails the healthcheck even when it just ran', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-err-'));
  fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({
    lastRunAt: new Date().toISOString(),
    lastStatus: 'error',
    lastError: 'supabase: 500',
  }));
  const health = spawnSync(process.execPath, [path.join(stationDir, 'scraper', 'healthcheck.cjs')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, SCRAPER_STATE_DIR: stateDir },
  });
  assert.strictEqual(health.status, 1);
  assert.match(health.stdout, /supabase: 500/);
});

test('an unreachable Supabase is reported, not swallowed', async () => {
  const { result, last } = await runTick(['--once'], {
    SUPABASE_URL: 'http://127.0.0.1:9',
    SUPABASE_SERVICE_ROLE_KEY: 'test-key',
  });
  assert.strictEqual(result.status, 1);
  assert.strictEqual(last.event, 'supabase_error');
});

test('the sheet writer creates the staging tab and appends with RAW values', async () => {
  const sheetSync = require(path.join(stationDir, 'scraper', 'lib', 'sheet-sync.cjs'));
  const calls = [];
  const fakeSheets = {
    spreadsheets: {
      get: async () => ({ data: { sheets: [{ properties: { title: 'Units' } }] } }),
      batchUpdate: async (args) => { calls.push(['batchUpdate', args]); return { data: {} }; },
    },
    values: {
      get: async (args) => { calls.push(['values.get', args]); return { data: { values: [] } }; },
      append: async (args) => { calls.push(['values.append', args]); return { data: {} }; },
    },
  };

  const created = await sheetSync.ensureTab(fakeSheets, 'SHEET_ID', 'WhatsApp_Inbox');
  assert.strictEqual(created.created, true);
  assert.strictEqual(calls[0][0], 'batchUpdate');
  assert.deepStrictEqual(calls[0][1].resource.requests[0].addSheet.properties, { title: 'WhatsApp_Inbox' });

  const ctx = { hashes: new Map(), now: Date.parse('2026-12-18T12:00:00Z'), lookbackDays: 90 };
  const rows = sheetSync.classifyBatch(fixture, ctx)
    .map(({ row, cls }) => sheetSync.buildInboxRow(row, cls, cls.promote ? 'eligible' : 'review'));
  await sheetSync.appendRows(fakeSheets, 'SHEET_ID', 'WhatsApp_Inbox', rows);

  const append = calls.find((c) => c[0] === 'values.append')[1];
  assert.strictEqual(append.valueInputOption, 'RAW', 'untrusted WhatsApp text must never be parsed as a formula');
  assert.strictEqual(append.insertDataOption, 'INSERT_ROWS');
  assert.strictEqual(append.range, 'WhatsApp_Inbox!A1');
  assert.strictEqual(append.resource.values.length, 6);
  assert.ok(append.resource.values.every((r) => r.length === sheetSync.INBOX_HEADERS.length));
});

test('a WhatsApp message starting with = is written as text, not as a formula', async () => {
  const sheetSync = require(path.join(stationDir, 'scraper', 'lib', 'sheet-sync.cjs'));
  const nasty = {
    ...fixture[0],
    raw_data: { ...fixture[0].raw_data, rawMessage: '=IMPORTXML("http://evil.example","//x")' },
  };
  const cls = sheetSync.classifyUnit(nasty, { hashes: new Map(), now: Date.parse('2026-12-18T12:00:00Z'), lookbackDays: 90 });
  const row = sheetSync.buildInboxRow(nasty, cls, 'eligible');
  assert.strictEqual(row[sheetSync.INBOX_HEADERS.indexOf('Raw Text')], '=IMPORTXML("http://evil.example","//x")');
  // The value is preserved verbatim; RAW input is what stops Sheets evaluating it.
});
