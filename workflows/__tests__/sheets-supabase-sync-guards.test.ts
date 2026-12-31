import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

/**
 * The sheets↔Supabase sync writes into the owner's master inventory tab. Its
 * dangerous state is the armed one: a run that clears a range and rewrites it
 * under a column set the tab does not have. These tests pin the three rules that
 * keep it disarmed by default - the dry-run default, the live opt-in for the
 * unverified Apps Script path, and the header contract checked before a clear.
 */
const SYNC = path.resolve(__dirname, '..', '14-sheets-supabase-sync', 'sync.js');

const sync = require(SYNC) as {
  MASTER_HEADERS: string[];
  isDryRun: (value: unknown) => boolean;
  requireAppsScriptLiveOptIn: (env: Record<string, string | undefined>) => boolean;
  headerOrder: (
    ctx: unknown,
    tab: string,
    headers: string[],
  ) => Promise<{ width: number; apply: (row: unknown[]) => unknown[]; sheetHeaders: string[] }>;
};

function stubSheetCtx(headerRow: unknown[]) {
  return {
    spreadsheetId: 'stub-spreadsheet',
    sheets: {
      spreadsheets: {
        values: {
          get: async () => ({ data: { values: [headerRow] } }),
        },
      },
    },
  };
}

describe('sheets↔Supabase sync fails closed', () => {
  describe('WF_DRY_RUN: absent means dry', () => {
    it('treats an absent or empty variable as a dry run', () => {
      expect(sync.isDryRun(undefined)).toBe(true);
      expect(sync.isDryRun(null)).toBe(true);
      expect(sync.isDryRun('')).toBe(true);
      expect(sync.isDryRun('   ')).toBe(true);
    });

    it('treats anything unrecognised as a dry run, so a typo cannot arm a write', () => {
      for (const value of ['1', 'true', 'yes', 'live', 'on', 'dry', 'dry-run', '0 ', 'nope']) {
        if (value === '0 ') continue; // trimmed to 0 on purpose - covered below
        expect(sync.isDryRun(value), `${value} must not arm a live run`).toBe(true);
      }
    });

    it('goes live only for the three explicit values, case and space tolerant', () => {
      for (const value of ['0', 'false', 'no', ' 0 ', 'FALSE', 'No']) {
        expect(sync.isDryRun(value), `${value} is the explicit live opt-in`).toBe(false);
      }
    });
  });

  describe('the live Apps Script path needs a second yes', () => {
    it('refuses a live write when the opt-in is absent or unrecognised', () => {
      for (const env of [{}, { WF_APPS_SCRIPT_LIVE: '' }, { WF_APPS_SCRIPT_LIVE: '0' }, { WF_APPS_SCRIPT_LIVE: 'live' }]) {
        expect(() => sync.requireAppsScriptLiveOptIn(env)).toThrow(/refused/);
      }
    });

    it('accepts an explicit opt-in', () => {
      expect(sync.requireAppsScriptLiveOptIn({ WF_APPS_SCRIPT_LIVE: '1' })).toBe(true);
      expect(sync.requireAppsScriptLiveOptIn({ WF_APPS_SCRIPT_LIVE: 'true' })).toBe(true);
    });

    it('names the way out in the refusal', () => {
      try {
        sync.requireAppsScriptLiveOptIn({});
        throw new Error('expected a refusal');
      } catch (err) {
        const message = (err as Error).message;
        expect(message).toContain('GOOGLE_SERVICE_ACCOUNT_JSON');
        expect(message).toContain('WF_APPS_SCRIPT_LIVE=1');
      }
    });
  });

  describe('the header is the contract, checked before anything is cleared', () => {
    it('refuses a tab whose header has no home for the columns this sync writes', async () => {
      // The live master tab carries the owner's 27 human-named columns.
      const ownerHeader = ['Unit Code', 'Date Added', 'Deal Type', 'Compound', 'Price (EGP)'];
      const ctx = stubSheetCtx(ownerHeader);
      await expect(sync.headerOrder(ctx, 'Master_Inventory', sync.MASTER_HEADERS)).rejects.toThrow(
        /does not match the columns this sync writes/,
      );
      await expect(sync.headerOrder(ctx, 'Master_Inventory', sync.MASTER_HEADERS)).rejects.toThrow(
        /nothing was cleared or written/,
      );
    });

    it('refuses a tab with no header row at all', async () => {
      await expect(sync.headerOrder(stubSheetCtx([]), 'Master_Inventory', sync.MASTER_HEADERS)).rejects.toThrow(
        /no header row/,
      );
    });

    it('places values by column name, never by position', async () => {
      // Same columns, deliberately reordered: the mapping has to follow the names.
      const shuffled = [...sync.MASTER_HEADERS].reverse();
      const order = await sync.headerOrder(stubSheetCtx(shuffled), 'Master_Inventory', sync.MASTER_HEADERS);
      const row = sync.MASTER_HEADERS.map((h) => `value-of-${h}`);
      const out = order.apply(row);
      expect(out).toHaveLength(shuffled.length);
      shuffled.forEach((header, i) => {
        expect(out[i]).toBe(`value-of-${header}`);
      });
    });
  });

  it('prints a loud LIVE banner before a live run touches the sheet', () => {
    const source = fs.readFileSync(SYNC, 'utf-8');
    expect(source).toContain('LIVE RUN — this run will CLEAR and REWRITE');
    expect(source).toContain('LIVE RUN — armed by WF_DRY_RUN=');
    // The dry run is labelled too, so an operator can tell the two apart at a glance.
    expect(source).toContain('(DRY-RUN)');
  });
});
