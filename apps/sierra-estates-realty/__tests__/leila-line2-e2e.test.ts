import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  handleLeilaLine2Message,
  handleLine2ConciergeWithFailover,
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
    async callOpenClaw({ event, memory }) {
      return {
        ok: true,
        replyText: `OpenClaw مع حضرتك! استلمت تفضيلاتك في ${memory.preferences.compound || 'التجمع الخامس'}، للتواصل: 01099988877`,
      };
    },
  };

  return { deps, memoryStore, clientRequests, bookings, telegramAlerts };
}

describe('Leila + OpenClaw Line-2 Concierge 5-Scenario E2E + Failover Suite', () => {
  test('Corpus loader reads Egyptian Arabic closer corpus & customer chat history from disk when present', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'leila-corpus-'));
    try {
      fs.mkdirSync(path.join(tmpRoot, 'data', 'customer-chat-history'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, 'data', 'sierra-sales-closer-nlp-corpus.json'),
        JSON.stringify({ deals: { d1: { compound: 'Mivida' }, d2: { compound: 'Hyde Park' } } }),
      );
      const lines = Array.from({ length: 120 }, (_, i) => `msg ${i} معاينة كمبوند التجمع`).join('\n');
      fs.writeFileSync(
        path.join(tmpRoot, 'data', 'customer-chat-history', 'محادثات_العملاء_المحددة_المجمعة_للتدريب.txt'),
        lines,
      );
      const profile = loadLeilaCorpusProfile(tmpRoot);
      expect(profile.loadedFromDisk).toBe(true);
      expect(profile.closerDealsCount).toBe(2);
      expect(profile.chatHistoryLines).toBeGreaterThan(100);
      expect(profile.egyptianToneMarkers).toContain('معاينة');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('Scenario 1: Live search prioritizes verified R2 photos first and redacts Owner_Phone', async () => {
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
        images: [
          'https://media.sierra-estates.net/units/SE-HP-VERIFIED/0.webp',
          'https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/property-media/units/SE-HP-VERIFIED/1.webp',
        ],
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
    expect(res.matchedUnits[0].code).toBe('SE-HP-VERIFIED');
    expect(res.matchedUnits[0].r2Photos.every((u) => u.startsWith('https://media.sierra-estates.net/'))).toBe(true);
    expect(JSON.stringify(res.matchedUnits)).not.toContain('01099988877');
    expect(res.replyText).not.toContain('01099988877');
    expect(res.replyText).toContain(LEILA_PUBLIC_PHONE);
  });

  test('Scenario 2: Shared client_memory persists across turns', async () => {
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
        images: ['https://media.sierra-estates.net/units/SE-MV-301/0.webp'],
      },
    ]);

    await handleLeilaLine2Message(
      { sessionId: 'line-2', clientPhone: '01055554444', clientName: 'كريم', message: 'شقة إيجار في ماونتن فيو' },
      deps,
    );
    const turn2 = await handleLeilaLine2Message(
      { sessionId: 'line-2', clientPhone: '01055554444', message: 'ميزانيتي 50 ألف ومحتاج 3 غرف' },
      deps,
    );

    expect(turn2.memory?.preferences.compound).toBe('Mountain View iCity');
    expect(turn2.memory?.turns.length).toBe(4);
    expect(memoryStore.get('+201055554444')?.lastCitedUnitCodes).toContain('SE-MV-301');
  });

  test('Scenario 3: Lead qualification saves request to Client_Requests', async () => {
    const { deps, clientRequests } = createInMemoryDeps([]);
    const res = await handleLeilaLine2Message(
      { sessionId: 'line-2', clientPhone: '01277778888', message: 'فيلا للبيع في ميفيدا 4 غرف بحد أقصى 25 مليون' },
      deps,
    );
    expect(res.savedClientRequest).toBe(true);
    expect(clientRequests[0]).toMatchObject({ compound: 'Mivida', dealType: 'sale', budgetMax: 25_000_000, bedrooms: 4 });
  });

  test('Scenario 4: Viewing booking routes to Ahmed Fawzy and alerts Telegram', async () => {
    const { deps, bookings, telegramAlerts } = createInMemoryDeps([]);
    const res = await handleLeilaLine2Message(
      { sessionId: 'line-2', clientPhone: '01144443333', message: 'عايز أحجز معاينة للوحدة SE-HP-VERIFIED بكرة الساعة 5' },
      deps,
    );
    expect(res.bookedViewing).toBe(true);
    expect(bookings[0].unitCode).toBe('SE-HP-VERIFIED');
    expect(telegramAlerts[0].kind).toBe('viewing_booking');
  });

  test('Scenario 5: Telegram handoff + strict line-6/line-7 isolation + Leila<->OpenClaw failover sharing client_memory', async () => {
    const { deps, memoryStore, telegramAlerts } = createInMemoryDeps([]);
    const handoff = await handleLeilaLine2Message(
      { sessionId: 'line-2', clientPhone: '01599991111', message: 'عندي مشكلة قانونية وعايز أكلم أحمد المدير' },
      deps,
    );
    expect(handoff.handedOffToAhmed).toBe(true);
    expect(telegramAlerts[0].kind).toBe('edge_case_handoff');

    const line6 = await handleLine2ConciergeWithFailover({ sessionId: 'line-6', clientPhone: '01011112222', message: 'hi' }, deps);
    const line7 = await handleLine2ConciergeWithFailover({ sessionId: 'line-7', clientPhone: '01011112222', message: 'hi' }, deps);
    expect(line6.handled).toBe(false);
    expect(line7.handled).toBe(false);

    // Leila -> OpenClaw failover shares client_memory AND redacts leaked phone
    memoryStore.set('+201022223333', {
      phone: '+201022223333',
      channelLine: 'line-2',
      activeAgent: 'leila',
      preferences: { compound: 'Mivida' },
      turns: [],
      lastCitedUnitCodes: [],
      stage: 'qualifying',
      updatedAt: new Date().toISOString(),
    });
    const failoverDeps: LeilaDependencies = {
      ...deps,
      async searchInventory() {
        throw new Error('simulated_primary_failure');
      },
    };
    const ocRes = await handleLine2ConciergeWithFailover(
      { sessionId: 'line-2', clientPhone: '01022223333', message: 'شقة للبيع في ميفيدا' },
      failoverDeps,
      { primary: 'leila' },
    );
    expect(ocRes.handled).toBe(true);
    expect(ocRes.activeAgent).toBe('openclaw');
    expect(ocRes.failoverTriggered).toBe(true);
    expect(ocRes.replyText).not.toContain('01099988877');
    expect(ocRes.replyText).toContain(LEILA_PUBLIC_PHONE);
    expect(memoryStore.get('+201022223333')?.activeAgent).toBe('openclaw');

    // OpenClaw -> Leila failover
    const revDeps: LeilaDependencies = {
      ...deps,
      async callOpenClaw() {
        return { ok: false, error: 'openclaw_timeout' };
      },
    };
    const backRes = await handleLine2ConciergeWithFailover(
      { sessionId: 'line-2', clientPhone: '01022223333', message: 'أهلاً' },
      revDeps,
      { primary: 'openclaw' },
    );
    expect(backRes.activeAgent).toBe('leila');
    expect(backRes.failoverTriggered).toBe(true);

    // Non-canonical Supabase project URL refused
    const prevUrl = process.env.SUPABASE_URL;
    const deadRef = Buffer.from('Z2F4ZnFjaWV0em9vbmxtYXRpb3Q=', 'base64').toString();
    process.env.SUPABASE_URL = `https://${deadRef}.supabase.co`;
    try {
      expect(() => createSupabaseLeilaDependencies()).toThrow(/non-canonical/i);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
    }
  });
});
