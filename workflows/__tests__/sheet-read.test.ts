/**
 * workflows/lib/sheet-read.js — the owner's master sheet read path.
 *
 * WHY (2026-12-14): the sheet stopped being link-shared and workflow 09 kept
 * exiting green with zero candidates, because the anonymous gviz CSV read
 * returns HTTP 401 on a private sheet. These tests pin the three behaviours
 * that fix that:
 *   1. with a service account, the tab named by the gid is read through the
 *      Sheets API (header row included, same shape as the CSV path);
 *   2. a gid that is not visible to the account fails with a message that
 *      lists the tabs it CAN see, instead of an empty candidate list;
 *   3. with no credentials the public gviz fallback still works, and a 401
 *      there says "the sheet is private and no service account is configured"
 *      rather than a bare HTTP code.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as crypto from 'crypto';
import { readSheetRows, resolveSheetTabTitle } from '../lib/sheet-read';

const ENV_KEYS = ['GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_SERVICE_ACCOUNT_KEY'] as const;
const saved: Record<string, string | undefined> = {};

function makeCredentials() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    client_email: 'sa@sierra-estates-test.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  vi.unstubAllGlobals();
});

describe('readSheetRows with a service account', () => {
  it('reads the tab the gid names, header row included', async () => {
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify(makeCredentials());
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(String(url));
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return jsonResponse({ access_token: 'test-token', expires_in: 3600 });
      }
      if (String(url).includes('/values/')) {
        return jsonResponse({ values: [['Code', 'Mobile'], ['SE-1', '201000000001']] });
      }
      return jsonResponse({
        sheets: [
          { properties: { sheetId: 1, title: 'Broker Inbox' } },
          { properties: { sheetId: 1734301610, title: 'Master_Inventory' } },
        ],
      });
    });

    const rows = await readSheetRows({ spreadsheetId: 'SHEET123', gid: '1734301610' });

    expect(rows).toEqual([['Code', 'Mobile'], ['SE-1', '201000000001']]);
    const valuesCall = urls.find((url) => url.includes('/values/')) ?? '';
    expect(decodeURIComponent(valuesCall)).toContain("'Master_Inventory'!A:ZZ");
    expect(urls.some((url) => url.includes('gviz'))).toBe(false);
  });

  it('names the tabs it can see when the gid is not one of them', async () => {
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify(makeCredentials());
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return jsonResponse({ access_token: 'test-token', expires_in: 3600 });
      }
      return jsonResponse({ sheets: [{ properties: { sheetId: 1, title: 'Broker Inbox' } }] });
    });

    await expect(readSheetRows({ spreadsheetId: 'SHEET123', gid: '1734301610' })).rejects.toThrow(
      /gid 1734301610 not found.*Broker Inbox/s,
    );
  });

  it('resolveSheetTabTitle returns the title for a matching gid', async () => {
    const sheets = {
      spreadsheets: {
        get: async () => ({
          data: { sheets: [{ properties: { sheetId: 42, title: 'Units' } }] },
        }),
      },
    };
    await expect(resolveSheetTabTitle(sheets as never, 'SHEET123', '42')).resolves.toBe('Units');
  });
});

describe('readSheetRows without credentials (public gviz fallback)', () => {
  it('reports a private sheet as a configuration problem, not a bare HTTP code', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: false,
      status: 401,
      text: async () => '<html>Sign in</html>',
      json: async () => ({}),
    }));

    await expect(
      readSheetRows({ spreadsheetId: 'SHEET123', gid: '1734301610', parseCsv: (text) => [text] }),
    ).rejects.toThrow(/sheet is private and no service account is configured.*GOOGLE_SERVICE_ACCOUNT_JSON/s);
  });

  it('still parses the CSV when the sheet is link-shared', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      text: async () => 'Code,Mobile\nSE-1,201000000001\n',
      json: async () => ({}),
    }));

    const rows = await readSheetRows({
      spreadsheetId: 'SHEET123',
      gid: '1734301610',
      parseCsv: (text) => text.trim().split('\n').map((line) => line.split(',')),
    });

    expect(rows).toEqual([['Code', 'Mobile'], ['SE-1', '201000000001']]);
  });
});
