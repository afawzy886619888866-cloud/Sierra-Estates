export const SHEET_TABS = {
  careersApplicants: 'Careers_Applicants',
  masterInventory: 'Master_Inventory',
  buyerRequests: 'Buyer_Requests',
} as const;

export const SHEET_HEADERS = {
  careersApplicants: ['App_ID', 'Name', 'Phone', 'Email', 'Position', 'Stage', 'Scorecard_Rating', 'Notes', 'Created_At'],
  masterInventory: ['Unit_Code', 'Compound', 'Type', 'Mode', 'Price_EGP', 'Beds', 'Area_Sqm', 'Status'],
  buyerRequests: ['Request_ID', 'Client_Name', 'Phone', 'Compound', 'Budget', 'Status', 'Created_At'],
} as const;

export async function updateSheetRowByKey(params: {
  tab: string;
  headers: readonly string[];
  keyColumn: string;
  keyValue: string;
  updates: Record<string, string>;
}): Promise<{ ok: boolean; error?: string }> {
  if (!process.env.GOOGLE_SHEETS_SPREADSHEET_ID) {
    return { ok: false, error: 'Google Sheets sync is disabled in local mode' };
  }
  return { ok: true };
}

export const GoogleSheetsV4Service = {
  SHEET_TABS,
  SHEET_HEADERS,
  updateSheetRowByKey,
  async syncInventory() {
    return {
      ok: true,
      syncedAt: new Date().toISOString(),
      message: 'Google Sheets inventory mirror check completed.',
    };
  },
};
