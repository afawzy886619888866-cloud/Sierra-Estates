import {
  handleLeilaLine2Message,
  loadLeilaCorpusProfile,
  createSupabaseLeilaDependencies,
  type LeilaClientMemory,
  type LeilaClientRequestRecord,
  type LeilaBookingRecord,
  type LeilaTelegramAlert,
  type LeilaDependencies,
} from '@/lib/server/leila-line2-agent';
import { LEILA_PUBLIC_PHONE } from '@/lib/prompts/leila';

function createInMemoryDeps(inventory: Array<Record<string, unknown>> = []) {
  const memoryStore = new Map<string, LeilaClientMemory>();
  const clientRequests: LeilaClientRequestRecord[] = [];
  const bookings: LeilaBookingRecord[] = [];
  const telegramAlerts: LeilaTelegramAlert[] = [];

  const deps: LeilaDependencies = {
    async loadMemory(phone) {
      return memoryStore.get(phone) || null;
    },
    async saveMemory(mem) {
      memoryStore.set(mem.phone, mem);
    },
    async searchInventory(prefs) {
      return inventory.filter((u) => {
        if (prefs.dealType && String(u.deal_type).toLowerCase() !== prefs.dealType) return false;
        if (prefs.compound && !String(u.compound).toLowerCase().includes(prefs.compound.toLowerCase())) return false;
        if (prefs.budgetMax && Number(u.price) > prefs.budgetMax * 1.15) return false;
        if (prefs.bedrooms && Number(u.bedrooms) < prefs.bedrooms) return false;
        return true;
      });
    },
    async saveClientRequest(req) {
      clientRequests.push(req);
      return { ok: true, id: `req-${clientRequests.length}` };
    },
    async saveBooking(booking) {
      bookings.push(booking);
      return { ok: true, id: `book-${bookings.length}` };
    },
    async notifyAhmedTelegram(alert) {
      telegramAlerts.push(alert);
      return { sent: true };
    },
  };

  return { deps, memoryStore, clientRequests, bookings, telegramAlerts };
}

describe('Leila (ليلى) Line-2 5-Scenario E2E Suite', () => {
  test('Corpus loader reads real Egyptian Arabic closer corpus & customer chat history from disk', () => {
    const profile = loadLeilaCorpusProfile();
    expect(profile.loadedFromDisk).toBe(true);
    expect(profile.closerDealsCount).toBeGreaterThan(0);
    expect(profile.chatHistoryLines).toBeGreaterThan(100);
    expect(profile.egyptianToneMarkers.length).toBeGreaterThan(0);
  });

  test('Scenario 1: Live inventory search prioritizes verified-photo available units and strictly redacts Owner_Phone', async () => {
    const secretOwnerPhone = '+201099988877';
    const { deps } = createInMemoryDeps([
      {
        id: 'u-no-photo',
        code: 'SE-HP-NOPHOTO',
        compound: 'Hyde Park',
        deal_type: 'sale',
        property_type: 'apartment',
        price: 8_200_000,
        area_sqm: 170,
        bedrooms: 3,
        status: 'available',
        publish_status: 'PUBLISHABLE',
        images: [],
        owner_phone: secretOwnerPhone,
      },
      {
        id: 'u-verified-photo',
        code: 'SE-HP-VERIFIED',
        compound: 'Hyde Park',
        deal_type: 'sale',
        property_type: 'apartment',
        price: 8_900_000,
        area_sqm: 185,
        bedrooms: 3,
        status: 'available',
        publish_status: 'PUBLISHABLE',
        images: ['https://cdn.example.com/1.webp', 'https://cdn.example.com/2.webp'],
        owner_phone: secretOwnerPhone,
      },
      {
        id: 'u-sold',
        code: 'SE-HP-SOLD',
        compound: 'Hyde Park',
        deal_type: 'sale',
        property_type: 'apartment',
        price: 7_500_000,
        area_sqm: 165,
        bedrooms: 3,
        status: 'sold',
        publish_status: 'PUBLISHABLE',
        images: ['https://cdn.example.com/sold.webp'],
        owner_phone: secretOwnerPhone,
      },
    ]);

    const res = await handleLeilaLine2Message(
      {
        sessionId: 'line-2',
        clientPhone: '01012345678',
        message: 'مساء الخير عايز شقة للبيع في هايد بارك 3 غرف في حدود 9 مليون',
      },
      deps,
    );

    expect(res.handled).toBe(true);
    expect(res.skillUsed).toBe('inventory_search');
    expect(res.matchedUnits.length).toBe(2);
    // Verified-photo unit MUST come first despite slightly higher price
    expect(res.matchedUnits[0].code).toBe('SE-HP-VERIFIED');
    expect(res.matchedUnits[0].hasVerifiedPhotos).toBe(true);
    // Owner phone MUST NEVER appear in matchedUnits or replyText
    expect(JSON.stringify(res.matchedUnits)).not.toContain('01099988877');
    expect(res.replyText).not.toContain('01099988877');
    expect(res.replyText).toContain(LEILA_PUBLIC_PHONE);
  });

  test('Scenario 2: Persistent per-client conversation memory merges preferences across turns', async () => {
    const { deps, memoryStore } = createInMemoryDeps([
      {
        id: 'u-mv-1',
        code: 'SE-MV-301',
        compound: 'Mountain View iCity',
        deal_type: 'rent',
        property_type: 'apartment',
        price: 45_000,
        area_sqm: 160,
        bedrooms: 3,
        status: 'available',
        images: ['https://cdn.example.com/mv1.webp'],
      },
    ]);

    // Turn 1: compound + deal type only
    const turn1 = await handleLeilaLine2Message(
      {
        sessionId: 'line-2',
        clientPhone: '01055554444',
        clientName: 'كريم',
        message: 'أهلاً، بدور على شقة إيجار في ماونتن فيو',
      },
      deps,
    );
    expect(turn1.handled).toBe(true);
    expect(turn1.memory?.preferences.compound).toBe('Mountain View iCity');
    expect(turn1.memory?.preferences.dealType).toBe('rent');

    // Turn 2: budget + bedrooms only (relies on persisted memory from Turn 1)
    const turn2 = await handleLeilaLine2Message(
      {
        sessionId: 'line-2',
        clientPhone: '01055554444',
        message: 'ميزانيتي 50 ألف ومحتاج 3 غرف',
      },
      deps,
    );
    expect(turn2.handled).toBe(true);
    expect(turn2.memory?.preferences.compound).toBe('Mountain View iCity');
    expect(turn2.memory?.preferences.dealType).toBe('rent');
    expect(turn2.memory?.preferences.budgetMax).toBe(50_000);
    expect(turn2.memory?.preferences.bedrooms).toBe(3);
    expect(turn2.memory?.turns.length).toBe(4);
    expect(turn2.matchedUnits[0]?.code).toBe('SE-MV-301');
    expect(memoryStore.get('+201055554444')?.lastCitedUnitCodes).toContain('SE-MV-301');
  });

  test('Scenario 3: Lead qualification saves structured request to Client_Requests when no exact unit matches', async () => {
    const { deps, clientRequests } = createInMemoryDeps([]);

    const res = await handleLeilaLine2Message(
      {
        sessionId: 'line-2',
        clientPhone: '01277778888',
        clientName: 'سارة',
        message: 'محتاجة فيلا للبيع في ميفيدا 4 غرف بحد أقصى 25 مليون',
      },
      deps,
    );

    expect(res.handled).toBe(true);
    expect(res.skillUsed).toBe('lead_qualification');
    expect(res.savedClientRequest).toBe(true);
    expect(clientRequests.length).toBe(1);
    expect(clientRequests[0]).toMatchObject({
      clientPhone: '+201277778888',
      compound: 'Mivida',
      dealType: 'sale',
      budgetMax: 25_000_000,
      bedrooms: 4,
      source: 'leila-line2',
    });
  });

  test('Scenario 4: Viewing / callback booking routes to Ahmed Fawzy and alerts Telegram', async () => {
    const { deps, bookings, telegramAlerts } = createInMemoryDeps([]);

    const res = await handleLeilaLine2Message(
      {
        sessionId: 'line-2',
        clientPhone: '01144443333',
        message: 'ممتاز، عايز أحجز معاينة للوحدة SE-HP-VERIFIED بكرة الساعة 5 العصر',
      },
      deps,
    );

    expect(res.handled).toBe(true);
    expect(res.skillUsed).toBe('viewing_booking');
    expect(res.bookedViewing).toBe(true);
    expect(bookings.length).toBe(1);
    expect(bookings[0].unitCode).toBe('SE-HP-VERIFIED');
    expect(bookings[0].publicPhone).toBe(LEILA_PUBLIC_PHONE);
    expect(telegramAlerts.length).toBe(1);
    expect(telegramAlerts[0].kind).toBe('viewing_booking');
    expect(res.replyText).toContain('أحمد فوزي');
    expect(res.replyText).toContain(LEILA_PUBLIC_PHONE);
  });

  test('Scenario 5: Edge-case handoff alerts Ahmed on Telegram AND channel isolation blocks line-6/line-7', async () => {
    const { deps, telegramAlerts } = createInMemoryDeps([]);

    // 5a: Edge case (legal/complaint/manager request) -> graceful Telegram handoff
    const handoffRes = await handleLeilaLine2Message(
      {
        sessionId: 'line-2',
        clientPhone: '01599991111',
        message: 'عندي مشكلة قانونية في العقد وعايز أكلم أحمد المدير فوراً',
      },
      deps,
    );
    expect(handoffRes.handled).toBe(true);
    expect(handoffRes.skillUsed).toBe('telegram_handoff');
    expect(handoffRes.handedOffToAhmed).toBe(true);
    expect(telegramAlerts.length).toBe(1);
    expect(telegramAlerts[0].kind).toBe('edge_case_handoff');
    expect(handoffRes.replyText).toContain(LEILA_PUBLIC_PHONE);

    // 5b: Channel isolation — owner outreach lines MUST NEVER trigger Leila
    const line6Blocked = await handleLeilaLine2Message(
      {
        sessionId: 'line-6',
        clientPhone: '01011112222',
        message: 'أهلاً',
      },
      deps,
    );
    expect(line6Blocked.handled).toBe(false);
    expect(line6Blocked.skillUsed).toBe('blocked_channel');

    const line7Blocked = await handleLeilaLine2Message(
      {
        sessionId: 'line-7',
        clientPhone: '01011112222',
        message: 'أهلاً',
      },
      deps,
    );
    expect(line7Blocked.handled).toBe(false);
    expect(line7Blocked.skillUsed).toBe('blocked_channel');

    // 5c: Retired Supabase project ref guard
    const prevUrl = process.env.SUPABASE_URL;
    process.env.SUPABASE_URL = 'https://gaxfqcietzoonlmatiot.supabase.co';
    try {
      expect(() => createSupabaseLeilaDependencies()).toThrow(/gaxfqcietzoonlmatiot/);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
    }
  });
});
