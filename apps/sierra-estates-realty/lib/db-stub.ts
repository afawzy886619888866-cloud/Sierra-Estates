// In-memory stub replacing @sierra-estates/db for local/AI Studio execution.
// Keeps realistic New Cairo inventory, leads, deals, agents, and admin data in memory.

export type RecordData = Record<string, unknown> & { id?: string };

const IN_MEMORY_DB: Record<string, RecordData[]> = {
  listings: [
    {
      id: 'se-miv-001',
      code: 'SE-MIV-S-245-0101',
      title: 'Corner Standalone Villa in Mivida',
      title_ar: 'فيلا مستقلة ناصية في ميفيدا',
      compound: 'Mivida',
      location_area: 'Fifth Settlement · Mivida',
      zone: '5th Settlement',
      city: 'New Cairo',
      property_type: 'Villa',
      deal_type: 'Sale',
      mode: 'sale',
      price: 28500000,
      price_egp: 28500000,
      currency: 'EGP',
      bedrooms: 4,
      bathrooms: 5,
      area_sqm: 385,
      finishing: 'Fully finished',
      status: 'verified',
      publish_status: 'published',
      is_direct_owner: true,
      advertiser_type: 'Direct Owner',
      ai_score: 9.4,
      freshness_score: 96,
      img: 'https://images.unsplash.com/photo-1613977257363-707ba9348227?auto=format&fit=crop&w=1200&q=80',
      images: [
        'https://images.unsplash.com/photo-1613977257363-707ba9348227?auto=format&fit=crop&w=1200&q=80',
        'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=1200&q=80',
      ],
      created_at: '2026-11-28T10:00:00Z',
    },
    {
      id: 'se-hp-002',
      code: 'SE-HP-S-185-0204',
      title: 'Park-View Apartment in Hyde Park',
      title_ar: 'شقة بإطلالة على الحديقة في هايد بارك',
      compound: 'Hyde Park',
      location_area: 'Fifth Settlement · Golden Square',
      zone: '5th Settlement',
      city: 'New Cairo',
      property_type: 'Apartment',
      deal_type: 'Sale',
      mode: 'sale',
      price: 9800000,
      price_egp: 9800000,
      currency: 'EGP',
      bedrooms: 3,
      bathrooms: 3,
      area_sqm: 185,
      finishing: 'Fully finished',
      status: 'verified',
      publish_status: 'published',
      is_direct_owner: true,
      advertiser_type: 'Direct Owner',
      ai_score: 9.2,
      freshness_score: 94,
      img: 'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80',
      images: [
        'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80',
      ],
      created_at: '2026-11-29T12:00:00Z',
    },
    {
      id: 'se-mvi-003',
      code: 'SE-MVI-R-210-0312',
      title: 'Furnished iVilla Garden in Mountain View iCity',
      title_ar: 'آي فيلا مفروشة بحديقة في ماونتن فيو أي سيتي',
      compound: 'Mountain View iCity',
      location_area: 'Fifth Settlement · iCity',
      zone: '5th Settlement',
      city: 'New Cairo',
      property_type: 'Duplex',
      deal_type: 'Rent',
      mode: 'rent',
      price: 55000,
      price_egp: 55000,
      currency: 'EGP',
      bedrooms: 3,
      bathrooms: 3,
      area_sqm: 210,
      finishing: 'Furnished',
      status: 'verified',
      publish_status: 'published',
      is_direct_owner: true,
      advertiser_type: 'Direct Owner',
      ai_score: 9.5,
      freshness_score: 98,
      img: 'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80',
      images: [
        'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80',
      ],
      created_at: '2026-11-30T09:00:00Z',
    },
    {
      id: 'se-est-004',
      code: 'SE-EST-S-165-0418',
      title: 'Modern 3BR Apartment in Eastown SODIC',
      title_ar: 'شقة حديثة ٣ غرف في إيستاون سوديك',
      compound: 'Eastown',
      location_area: 'Fifth Settlement · 90th Street',
      zone: '5th Settlement',
      city: 'New Cairo',
      property_type: 'Apartment',
      deal_type: 'Sale',
      mode: 'sale',
      price: 11200000,
      price_egp: 11200000,
      currency: 'EGP',
      bedrooms: 3,
      bathrooms: 2,
      area_sqm: 165,
      finishing: 'Fully finished',
      status: 'verified',
      publish_status: 'published',
      is_direct_owner: false,
      advertiser_type: 'Agency',
      ai_score: 9.0,
      freshness_score: 91,
      img: 'https://images.unsplash.com/photo-1600566753376-12c8ab7fb75b?auto=format&fit=crop&w=1200&q=80',
      images: [
        'https://images.unsplash.com/photo-1600566753376-12c8ab7fb75b?auto=format&fit=crop&w=1200&q=80',
      ],
      created_at: '2026-12-01T08:00:00Z',
    },
    {
      id: 'se-vil-005',
      code: 'SE-VIL-S-260-0507',
      title: 'Sky Townhouse in Villette SODIC',
      title_ar: 'تاون هاوس في فيليت سوديك',
      compound: 'Villette',
      location_area: 'Fifth Settlement · Golden Square',
      zone: '5th Settlement',
      city: 'New Cairo',
      property_type: 'Townhouse',
      deal_type: 'Sale',
      mode: 'sale',
      price: 21500000,
      price_egp: 21500000,
      currency: 'EGP',
      bedrooms: 4,
      bathrooms: 4,
      area_sqm: 260,
      finishing: 'Semi-finished',
      status: 'verified',
      publish_status: 'published',
      is_direct_owner: true,
      advertiser_type: 'Direct Owner',
      ai_score: 9.3,
      freshness_score: 93,
      img: 'https://images.unsplash.com/photo-1600047509807-ba8f99d2cdde?auto=format&fit=crop&w=1200&q=80',
      images: [
        'https://images.unsplash.com/photo-1600047509807-ba8f99d2cdde?auto=format&fit=crop&w=1200&q=80',
      ],
      created_at: '2026-12-01T14:00:00Z',
    },
    {
      id: 'se-taj-006',
      code: 'SE-TAJ-R-145-0602',
      title: 'Ultra-Super Lux Apartment in Taj City',
      title_ar: 'شقة ألترا سوبر لوكس للإيجار في تاج سيتي',
      compound: 'Taj City',
      location_area: 'New Cairo · Ring Road',
      zone: 'New Cairo',
      city: 'New Cairo',
      property_type: 'Apartment',
      deal_type: 'Rent',
      mode: 'rent',
      price: 38000,
      price_egp: 38000,
      currency: 'EGP',
      bedrooms: 2,
      bathrooms: 2,
      area_sqm: 145,
      finishing: 'Furnished',
      status: 'verified',
      publish_status: 'published',
      is_direct_owner: true,
      advertiser_type: 'Direct Owner',
      ai_score: 8.9,
      freshness_score: 95,
      img: 'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=1200&q=80',
      images: [
        'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=1200&q=80',
      ],
      created_at: '2026-12-02T09:30:00Z',
    },
    {
      id: 'se-mad-007',
      code: 'SE-MAD-R-130-0711',
      title: 'B11 Garden Apartment in Madinaty',
      title_ar: 'شقة بحديقة في B11 مدينتي',
      compound: 'Madinaty',
      location_area: 'Madinaty · B11',
      zone: 'Madinaty',
      city: 'New Cairo',
      property_type: 'Apartment',
      deal_type: 'Rent',
      mode: 'rent',
      price: 24000,
      price_egp: 24000,
      currency: 'EGP',
      bedrooms: 3,
      bathrooms: 2,
      area_sqm: 130,
      finishing: 'Furnished',
      status: 'verified',
      publish_status: 'published',
      is_direct_owner: true,
      advertiser_type: 'Direct Owner',
      ai_score: 8.8,
      freshness_score: 92,
      img: 'https://images.unsplash.com/photo-1600585154526-990dced4db0d?auto=format&fit=crop&w=1200&q=80',
      images: [
        'https://images.unsplash.com/photo-1600585154526-990dced4db0d?auto=format&fit=crop&w=1200&q=80',
      ],
      created_at: '2026-12-02T11:00:00Z',
    },
    {
      id: 'se-ph-008',
      code: 'SE-PH-S-310-0803',
      title: 'Twin House in Palm Hills New Cairo',
      title_ar: 'توين هاوس في بالم هيلز القاهرة الجديدة',
      compound: 'Palm Hills NC',
      location_area: 'Fifth Settlement · Palm Hills',
      zone: '5th Settlement',
      city: 'New Cairo',
      property_type: 'Twin House',
      deal_type: 'Sale',
      mode: 'sale',
      price: 24900000,
      price_egp: 24900000,
      currency: 'EGP',
      bedrooms: 4,
      bathrooms: 4,
      area_sqm: 310,
      finishing: 'Core & shell',
      status: 'verified',
      publish_status: 'published',
      is_direct_owner: false,
      advertiser_type: 'Agency',
      ai_score: 9.2,
      freshness_score: 90,
      img: 'https://images.unsplash.com/photo-1600573472591-ee6b68d14c68?auto=format&fit=crop&w=1200&q=80',
      images: [
        'https://images.unsplash.com/photo-1600573472591-ee6b68d14c68?auto=format&fit=crop&w=1200&q=80',
      ],
      created_at: '2026-12-02T15:00:00Z',
    },
  ],
  leads: [],
  deals: [],
  agents_registry: [
    {
      id: 'sierra-bot',
      name: 'Sierra Bot',
      description: 'Primary AI concierge — handles client queries & property recommendations.',
      emoji: '🤖',
      color: '#C8961A',
      status: 'Online',
      load: 42,
      tasks: 1203,
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'leila-bilingual',
      name: 'Leila / Lola',
      description: 'Bilingual Arabic specialist — translates listings & handles negotiations.',
      emoji: '🐪',
      color: '#1E88D9',
      status: 'Online',
      load: 35,
      tasks: 889,
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'stage-9-closer',
      name: 'Stage-9 Closer',
      description: 'Automated deal engine — drafts contracts and viewing follow-ups.',
      emoji: '💼',
      color: '#34D399',
      status: 'Online',
      load: 28,
      tasks: 421,
      updatedAt: new Date().toISOString(),
    },
  ],
  system_status: [
    {
      id: 'whatsapp_node',
      status: 'active',
      lastPulse: new Date().toISOString(),
      lastError: null,
    },
  ],
  profiles: [
    {
      id: 'admin-local',
      email: 'admin@sierra-estates.net',
      role: 'superadmin',
      name: 'Sierra Admin',
    },
  ],
  access_requests: [],
  applicants: [],
  career_applications: [],
  audit_logs: [],
  automation_rules: [],
  automation_executions: [],
  bot_scripts: [],
  activities: [],
  viewings: [],
  followups: [],
  whatsapp_queue: [],
};

export function isSupabaseAdminConfigured(): boolean {
  return false;
}

function getTable(name: string): RecordData[] {
  if (!IN_MEMORY_DB[name]) IN_MEMORY_DB[name] = [];
  return IN_MEMORY_DB[name];
}

export async function listRecords<T = RecordData>(
  table: string,
  opts?: {
    select?: string;
    where?: Array<{ column: string; value: unknown }>;
    limit?: number;
    orderBy?: { column: string; ascending?: boolean };
  },
): Promise<T[]> {
  let rows = [...getTable(table)];
  if (opts?.where?.length) {
    for (const w of opts.where) {
      rows = rows.filter((r) => r[w.column] === w.value);
    }
  }
  if (opts?.orderBy) {
    const { column, ascending = true } = opts.orderBy;
    rows.sort((a, b) => {
      const av = String(a[column] ?? '');
      const bv = String(b[column] ?? '');
      return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
    });
  }
  if (opts?.limit && opts.limit > 0) {
    rows = rows.slice(0, opts.limit);
  }
  return rows as unknown as T[];
}

export async function getRecord<T = RecordData>(table: string, id: string): Promise<T | null> {
  const row = getTable(table).find((r) => String(r.id) === String(id));
  return (row as unknown as T) ?? null;
}

export async function insertRecord<T = RecordData>(
  table: string,
  data: Record<string, unknown>,
): Promise<T> {
  const rows = getTable(table);
  const id = String(data.id ?? `${table}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const row: RecordData = { ...data, id, created_at: data.created_at ?? new Date().toISOString() };
  rows.unshift(row);
  return row as unknown as T;
}

export async function updateRecord<T = RecordData>(
  table: string,
  id: string,
  data: Record<string, unknown>,
): Promise<T | null> {
  const rows = getTable(table);
  const idx = rows.findIndex((r) => String(r.id) === String(id));
  if (idx === -1) return null;
  rows[idx] = { ...rows[idx], ...data, updated_at: new Date().toISOString() };
  return rows[idx] as unknown as T;
}

export async function deleteRecord(table: string, id: string): Promise<boolean> {
  const rows = getTable(table);
  const idx = rows.findIndex((r) => String(r.id) === String(id));
  if (idx === -1) return false;
  rows.splice(idx, 1);
  return true;
}

export function getSupabaseAdmin() {
  const buildQuery = (table: string) => {
    let rows = [...getTable(table)];
    const api: any = {
      select: () => api,
      eq: (col: string, val: unknown) => {
        rows = rows.filter((r) => r[col] === val);
        return api;
      },
      neq: (col: string, val: unknown) => {
        rows = rows.filter((r) => r[col] !== val);
        return api;
      },
      ilike: (col: string, pat: string) => {
        const needle = pat.replace(/%/g, '').toLowerCase();
        rows = rows.filter((r) => String(r[col] ?? '').toLowerCase().includes(needle));
        return api;
      },
      order: () => api,
      limit: (n: number) => {
        rows = rows.slice(0, n);
        return api;
      },
      single: async () => ({ data: rows[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      insert: async (payload: any) => {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = [];
        for (const item of items) inserted.push(await insertRecord(table, item));
        return { data: inserted, error: null };
      },
      upsert: async (payload: any) => {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const existing = getTable(table).find((r) => r.key === item.key || (item.id && r.id === item.id));
          if (existing && existing.id) {
            await updateRecord(table, String(existing.id), item);
          } else {
            await insertRecord(table, item);
          }
        }
        return { data: items, error: null };
      },
      update: (patch: Record<string, unknown>) => ({
        eq: async (col: string, val: unknown) => {
          for (const r of getTable(table)) {
            if (r[col] === val && r.id) await updateRecord(table, String(r.id), patch);
          }
          return { data: null, error: null };
        },
      }),
      delete: () => ({
        eq: async (col: string, val: unknown) => {
          const tableArr = getTable(table);
          for (let i = tableArr.length - 1; i >= 0; i--) {
            if (tableArr[i][col] === val) tableArr.splice(i, 1);
          }
          return { data: null, error: null };
        },
      }),
      then: (resolve: (val: { data: any[]; error: null; count: number }) => void) =>
        resolve({ data: rows, error: null, count: rows.length }),
    };
    return api;
  };

  return {
    from: (table: string) => buildQuery(table),
    auth: {
      getUser: async (_token?: string) => ({
        data: { user: { id: 'admin-local', email: 'admin@sierra-estates.net' } },
        error: null,
      }),
    },
  };
}
