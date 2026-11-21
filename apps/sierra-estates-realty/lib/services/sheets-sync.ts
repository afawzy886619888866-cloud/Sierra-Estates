import {
  createSheets,
  loadGoogleServiceAccount,
} from '@/lib/server/google-sheets-rest';

/** Env key (raw/base64 + alias) → local-dev keyFile fallback, same order as before. */
function resolveServiceAccountCredentials() {
  return loadGoogleServiceAccount({ tag: 'GoogleSheetsSync', keyFileFallback: './config/service_account.json' });
}

/**
 * SIERRA ESTATES — GOOGLE SHEETS DUAL-INGESTION PROTOCOL
 */
export const GoogleSheetsSync = {
  /**
   * Appends a new lead or property to the master log.
   */
  async appendRow(sheetName: 'Leads' | 'Inventory', data: Record<string, any>) {
    console.log(`[GoogleSheetsSync] Syncing to ${sheetName}...`);

    try {
      const spreadsheetId = (process.env.MASTER_SHEET_ID || process.env.GOOGLE_SHEET_ID || '').trim();
      if (!spreadsheetId) {
        return { success: false, skipped: true, error: 'Google Sheets MASTER_SHEET_ID not configured' };
      }

      const credentials = resolveServiceAccountCredentials();
      if (!credentials) {
        return { success: false, skipped: true, error: 'Google Sheets credentials not configured' };
      }
      const sheets = createSheets(credentials);
      const values = [Object.values(data)];

      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: `${sheetName}!A1`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values },
      });

      return {
        success: true,
        timestamp: new Date().toISOString(),
      };
    } catch (error: any) {
      console.error(`[GoogleSheetsSync] Error:`, error.message);
      return { success: false, error: error.message };
    }
  },
};
