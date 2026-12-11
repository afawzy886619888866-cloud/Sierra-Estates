/** Pure helpers for the simple Easy Listing paste form (no React, no I/O). */
export type PasteRole = 'OWNER' | 'BROKER' | 'AGENT';

export interface PasteForm {
  role: PasteRole | '';
  name: string;
  phone: string;
  details: string;
}

export interface EasyListingRequest {
  role: PasteRole;
  name: string;
  phone?: string;
  details: string;
}

/** Returns an error key, or the request body to POST to /api/easy-listing. */
export function buildEasyListingRequest(
  f: PasteForm,
): { error: 'role' | 'name' | 'details' } | { body: EasyListingRequest } {
  if (!f.role) return { error: 'role' };
  const name = f.name.trim();
  if (name.length < 2) return { error: 'name' };
  const details = f.details.trim();
  if (details.length < 5) return { error: 'details' };
  const phone = f.phone.replace(/[^\d+]/g, '');
  return {
    body: {
      role: f.role,
      name: name.slice(0, 120),
      ...(phone.length >= 8 ? { phone } : {}),
      details: details.slice(0, 4000),
    },
  };
}

export const DESTINATION_LABEL: Record<string, { ar: string; en: string }> = {
  MAIN_INVENTORY: { ar: 'المخزون الرئيسي (قيد المراجعة)', en: 'Main inventory (pending review)' },
  MAP_SHEET: { ar: 'شيت الخريطة (وسطاء)', en: 'Map sheet (brokers)' },
};
