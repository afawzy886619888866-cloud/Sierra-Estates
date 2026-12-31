import {
  PROPERTY_FINDER_MAX_TITLE_CHARS,
  PUBLIC_BRAND_NAME,
  buildAllPublicListingTemplates,
  buildFacebookArabicListingTemplate,
  buildPropertyFinderArabicTitle,
  buildWhatsAppListingTemplate,
  extractBedroomsToken2027,
  extractFurnishingCode2027,
  generateSierra2027UnitCode,
  isLegacySierraUnitCode,
  isSierra2027UnitCode,
  normalizeArabicDigits,
  parseAndFormatPrice2027,
  resolveCompoundCode2027,
} from '@/lib/openclaw/unit-code-2027';
import {
  SIERRA_PUBLIC_PHONE_DISPLAY,
  SIERRA_PUBLIC_SITE,
} from '@/lib/openclaw/direct-owner-firewall';
import {
  handleArabicCeoCommand,
  parseArabicCeoCommand,
} from '@/lib/openclaw/coo-roles';
import { runSierraCeoAnalystCommandSkill } from '@/lib/openclaw/skills';
import {
  UnifiedMemoryAdapter,
  createInMemoryUnifiedMemoryStore,
} from '@/lib/openclaw/unified-memory-adapter';
import {
  LEILA_CLIENT_INTAKE_PROMPT_AR,
  buildStructuredArabicIntakePrompt,
  handleLeilaLine2Message,
  type LeilaClientMemory,
  type LeilaDependencies,
} from '@/lib/server/leila-line2-agent';

describe('Sierra 2027 Unit Coder, Public Templates, Arabic CEO Commands & Leila Structured Intake', () => {
  const OWNER_PHONE_E164 = '+201099776655';
  const OWNER_PHONE_LOCAL = '01099776655';
  const OWNER_NAME = 'Tarek El-Gamal';

  describe('1. 2027 Unit Coder — Compounds, Furnishing Order, Bedrooms, Price & Collision Serial', () => {
    it('maps all 19 Arabic & English compounds accurately and falls back to first 2 uppercase Latin letters', () => {
      const cases: Array<[string, string]> = [
        ['Mivida', 'MI'],
        ['ميفيدا', 'MI'],
        ['Mountain View', 'MV'],
        ['ماونتن فيو', 'MV'],
        ['Mountain View iCity', 'MVI'],
        ['ماونتن فيو آي سيتي', 'MVI'],
        ['Hyde Park', 'HP'],
        ['هايد بارك', 'HP'],
        ['Lake View', 'LV'],
        ['ليك فيو', 'LV'],
        ['Cairo Festival City', 'CFC'],
        ['كايرو فيستيفال', 'CFC'],
        ['Villette', 'VS'],
        ['فيليت', 'VS'],
        ['Gardenia', 'GC'],
        ['جاردينيا', 'GC'],
        ['Al Rehab', 'RH'],
        ['الرحاب', 'RH'],
        ['El Shorouk', 'ES'],
        ['الشروق', 'ES'],
        ['Palm Hills', 'PH'],
        ['بالم هيلز', 'PH'],
        ['Madinaty', 'MD'],
        ['مدينتي', 'MD'],
        ['Eastown', 'ET'],
        ['إيست تاون', 'ET'],
        ['Taj City', 'TC'],
        ['تاج سيتي', 'TC'],
        ['Swan Lake', 'SL'],
        ['سوان ليك', 'SL'],
        ['District 5', 'D5'],
        ['ديستريكت 5', 'D5'],
        ['Katameya Dunes', 'KD'],
        ['قطامية ديونز', 'KD'],
        ['Sarai', 'SR'],
        ['سراي', 'SR'],
        ['North Coast', 'NC'],
        ['الساحل الشمالي', 'NC'],
        ['Zed East', 'ZE'],
        ['Badya', 'BA'],
      ];

      for (const [input, expected] of cases) {
        expect(resolveCompoundCode2027(input)).toBe(expected);
      }
    });

    it('enforces strict furnishing precedence so غير مفروش / unfurnished -> U and نصف مفروش -> S (never F)', () => {
      expect(extractFurnishingCode2027('غير مفروش')).toBe('U');
      expect(extractFurnishingCode2027('شقة غير مفروشة في ميفيدا')).toBe('U');
      expect(extractFurnishingCode2027('unfurnished apartment')).toBe('U');
      expect(extractFurnishingCode2027('نصف مفروش')).toBe('S');
      expect(extractFurnishingCode2027('semi-furnished')).toBe('S');
      expect(extractFurnishingCode2027('semi')).toBe('S');
      expect(extractFurnishingCode2027('بالمطبخ والتكييفات')).toBe('K');
      expect(extractFurnishingCode2027('with kitchen cabinets')).toBe('K');
      expect(extractFurnishingCode2027('مفروش بالكامل')).toBe('F');
      expect(extractFurnishingCode2027('fully furnished')).toBe('F');
    });

    it('extracts studio -> 0, غرفتين -> 2, and Arabic-Indic / Latin bedroom counts', () => {
      expect(extractBedroomsToken2027({ text: 'استوديو للإيجار في ميفيدا' })).toBe('0');
      expect(extractBedroomsToken2027({ text: 'Modern Studio in Eastown' })).toBe('0');
      expect(extractBedroomsToken2027({ text: 'شقة غرفتين نوم في هايد بارك' })).toBe('2');
      expect(extractBedroomsToken2027({ text: 'شقة ٣ غرف في مدينتي' })).toBe('3');
      expect(extractBedroomsToken2027({ bedrooms: 4 })).toBe('4');
    });

    it('formats Arabic-Indic digits, preserves 1 decimal (2.5M NOT 3M), and supports EGP, USD, and AED', () => {
      expect(normalizeArabicDigits('٢.٥ مليون')).toBe('2.5 مليون');
      expect(parseAndFormatPrice2027('٢.٥ مليون').formatted).toBe('2.5M');
      expect(parseAndFormatPrice2027(2_500_000).formatted).toBe('2.5M');
      expect(parseAndFormatPrice2027('2.5m').formatted).toBe('2.5M');
      expect(parseAndFormatPrice2027(35_000).formatted).toBe('35K');
      expect(parseAndFormatPrice2027('٣٥ ألف').formatted).toBe('35K');
      expect(parseAndFormatPrice2027('35 الف').formatted).toBe('35K');
      expect(parseAndFormatPrice2027(10_000_000).formatted).toBe('10M');
      expect(parseAndFormatPrice2027('$3,000').formatted).toBe('$3K');
      expect(parseAndFormatPrice2027('3k', 'USD').formatted).toBe('$3K');
      expect(parseAndFormatPrice2027('45,000 AED').formatted).toBe('45K AED');
      expect(parseAndFormatPrice2027('45k', 'AED').formatted).toBe('45K AED');
    });

    it('generates SE27R/SE27S codes distinct from legacy SE-RNT/SE-SL and increments collision-proof serials (-01, -02, -03)', () => {
      const first = generateSierra2027UnitCode({
        mode: 'sale',
        compound: 'ميفيدا',
        bedrooms: 3,
        furnishing: 'غير مفروش',
        price: '٢.٥ مليون',
      });
      expect(first.code).toBe('SE27S-MI-3U-2.5M-01');
      expect(isSierra2027UnitCode(first.code)).toBe(true);
      expect(isLegacySierraUnitCode(first.code)).toBe(false);
      expect(isLegacySierraUnitCode('SE-RNT-MI-001')).toBe(true);
      expect(isLegacySierraUnitCode('SE-SL-HP-042')).toBe(true);

      const second = generateSierra2027UnitCode({
        mode: 'sale',
        compound: 'Mivida',
        bedrooms: 3,
        furnishing: 'unfurnished',
        price: 2_500_000,
        existingCodes: [first.code],
      });
      expect(second.code).toBe('SE27S-MI-3U-2.5M-02');

      const third = generateSierra2027UnitCode({
        mode: 'sale',
        compound: 'Mivida',
        bedrooms: 3,
        furnishing: 'unfurnished',
        price: 2_500_000,
        existingCodes: [first.code, second.code],
      });
      expect(third.code).toBe('SE27S-MI-3U-2.5M-03');

      const studioRentUsd = generateSierra2027UnitCode({
        mode: 'rent',
        compound: 'Mountain View iCity',
        rawText: 'استوديو مفروش للإيجار',
        price: '$3,000',
      });
      expect(studioRentUsd.code).toBe('SE27R-MVI-0F-$3K-01');
    });
  });

  describe('2. Public Content Templates — Solo-Operator Privacy Firewall & <=50-char PF Title', () => {
    const unitWithOwnerPii = {
      id: 'u-2027-1',
      compound: 'Mountain View iCity',
      property_type: 'Apartment',
      deal_type: 'rent',
      bedrooms: 2,
      furnishing: 'غير مفروش',
      area_sqm: 145,
      price: 35_000,
      owner_type: 'owner',
      owner_phone: OWNER_PHONE_E164,
      Owner_Phone: OWNER_PHONE_LOCAL,
      owner_name: OWNER_NAME,
      notes: `Direct from ${OWNER_NAME}, call ${OWNER_PHONE_LOCAL} or ${OWNER_PHONE_E164}`,
    };

    it('shows Sierra Estates + +20 113 389 2192 + sierra-estates.net and redacts Owner_Phone & owner name across ALL templates', () => {
      const bundle = buildAllPublicListingTemplates(unitWithOwnerPii);
      expect(bundle.unitCode).toBe('SE27R-MVI-2U-35K-01');

      // Property Finder Arabic title strictly <= 50 characters
      expect(bundle.propertyFinderTitle.length).toBeGreaterThan(0);
      expect(bundle.propertyFinderTitle.length).toBeLessThanOrEqual(PROPERTY_FINDER_MAX_TITLE_CHARS);
      expect(bundle.propertyFinder.title).toBe(bundle.propertyFinderTitle);
      expect(bundle.propertyFinder.contactName).toBe(PUBLIC_BRAND_NAME);
      expect(bundle.propertyFinder.contactPhone).toBe(SIERRA_PUBLIC_PHONE_DISPLAY);
      expect(bundle.propertyFinder.website).toBe(SIERRA_PUBLIC_SITE);

      const allOutputs = [
        bundle.whatsapp,
        bundle.facebookArabic,
        bundle.propertyFinder.title,
        bundle.propertyFinder.description,
        buildWhatsAppListingTemplate(unitWithOwnerPii),
        buildFacebookArabicListingTemplate(unitWithOwnerPii),
      ];

      for (const output of allOutputs) {
        expect(output).not.toContain(OWNER_PHONE_E164);
        expect(output).not.toContain(OWNER_PHONE_LOCAL);
        expect(output).not.toContain('1099776655');
        expect(output).not.toContain(OWNER_NAME);
      }

      for (const marketingText of [bundle.whatsapp, bundle.facebookArabic, bundle.propertyFinder.description]) {
        expect(marketingText).toContain(PUBLIC_BRAND_NAME);
        expect(marketingText).toContain(SIERRA_PUBLIC_PHONE_DISPLAY);
        expect(marketingText).toContain(SIERRA_PUBLIC_SITE);
      }
    });

    it('caps Property Finder Arabic title at <= 50 characters even with very long compound names', () => {
      const longCompoundTitle = buildPropertyFinderArabicTitle({
        compound: 'Mountain View iCity New Cairo Fifth Settlement Phase Four Lagoon Park',
        property_type: 'Standalone Villa',
        deal_type: 'sale',
        bedrooms: 5,
        area_sqm: 420,
        price: 35_000_000,
      });
      expect(longCompoundTitle.length).toBeLessThanOrEqual(50);
    });
  });

  describe('3. Arabic CEO Commands (Role 1 & sierra-ceo-analyst) & Leila Structured Intake Prompt', () => {
    it('routes all 5 Arabic CEO commands accurately and redacts owner PII in search results', async () => {
      expect(parseArabicCeoCommand('تقرير نهاري')?.command).toBe('daily_report');
      expect(parseArabicCeoCommand('وحدات جديدة')?.command).toBe('new_units');
      expect(parseArabicCeoCommand('عملاء جدد')?.command).toBe('new_clients');
      expect(parseArabicCeoCommand('معاينات اليوم')?.command).toBe('today_viewings');
      expect(parseArabicCeoCommand('بحث ميفيدا')).toEqual({
        command: 'search',
        rawText: 'بحث ميفيدا',
        keyword: 'ميفيدا',
      });

      const memoryAdapter = new UnifiedMemoryAdapter(createInMemoryUnifiedMemoryStore());
      const sampleInventory = [
        {
          id: 'inv-1',
          code: 'SE27S-MI-3U-10M-01',
          compound: 'ميفيدا',
          deal_type: 'sale',
          price: 10_000_000,
          owner_type: 'owner',
          owner_phone: OWNER_PHONE_E164,
          owner_name: OWNER_NAME,
          images: ['https://media.sierra-estates.net/1.jpg'],
        },
      ];

      const daily = await runSierraCeoAnalystCommandSkill({
        message: 'تقرير نهاري',
        dateKey: '2027-01-01',
        inventory: sampleInventory,
        newUnits: sampleInventory,
        newClients: [{ clientName: 'Karim', compound: 'Mivida', dealType: 'sale', budgetMax: 11_000_000 }],
        todayViewings: [{ unitCode: 'SE27S-MI-3U-10M-01', compound: 'Mivida', clientName: 'Karim', scheduledAt: '16:00' }],
        memoryAdapter,
      });
      expect(daily.skillId).toBe('sierra-ceo-analyst');
      expect(daily.commandResult.matched).toBe(true);
      expect(daily.commandResult.command).toBe('daily_report');
      expect(daily.commandResult.persistedToUnifiedMemory).toBe(true);
      expect(daily.commandResult.replyText).toContain('التقرير النهاري');

      const newUnitsRes = await handleArabicCeoCommand({
        message: 'وحدات جديدة',
        newUnits: sampleInventory,
      });
      expect(newUnitsRes.command).toBe('new_units');
      expect(newUnitsRes.itemCount).toBe(1);
      expect(newUnitsRes.replyText).toContain('SE27S-MI-3U-10M-01');

      const newClientsRes = await handleArabicCeoCommand({
        message: 'عملاء جدد',
        newClients: [{ clientName: 'Karim', compound: 'Mivida', dealType: 'sale', budgetMax: 11_000_000 }],
      });
      expect(newClientsRes.command).toBe('new_clients');
      expect(newClientsRes.itemCount).toBe(1);
      expect(newClientsRes.replyText).toContain('Karim');

      const viewingsRes = await handleArabicCeoCommand({
        message: 'معاينات اليوم',
        todayViewings: [{ unitCode: 'SE27S-MI-3U-10M-01', compound: 'Mivida', clientName: 'Karim', scheduledAt: '16:00' }],
      });
      expect(viewingsRes.command).toBe('today_viewings');
      expect(viewingsRes.itemCount).toBe(1);
      expect(viewingsRes.replyText).toContain('16:00');

      const searchRes = await handleArabicCeoCommand({
        message: 'بحث ميفيدا',
        inventory: sampleInventory,
      });
      expect(searchRes.command).toBe('search');
      expect(searchRes.keyword).toBe('ميفيدا');
      expect(searchRes.itemCount).toBe(1);
      expect(searchRes.replyText).toContain('SE27S-MI-3U-10M-01');
      expect(searchRes.replyText).not.toContain(OWNER_PHONE_E164);
      expect(searchRes.replyText).not.toContain(OWNER_NAME);
    });

    it('uses structured Arabic client intake prompt in Leila on greeting and partial qualification', async () => {
      const adapter = new UnifiedMemoryAdapter(createInMemoryUnifiedMemoryStore());
      const deps: LeilaDependencies = {
        loadMemory: (phone) => adapter.readClientMemory<LeilaClientMemory>(phone),
        saveMemory: async (mem) => {
          await adapter.writeClientMemory(mem.phone, mem, 'leila-line2');
        },
        searchInventory: async () => [],
        saveClientRequest: async () => ({ ok: true, id: 'req-intake' }),
        saveBooking: async () => ({ ok: true }),
        notifyAhmedTelegram: async () => ({ sent: true }),
      };

      const greet = await handleLeilaLine2Message(
        {
          sessionId: 'line-2',
          clientPhone: '+201022223333',
          message: 'مساء الخير',
        },
        deps,
      );
      expect(greet.handled).toBe(true);
      expect(greet.replyText).toBe(LEILA_CLIENT_INTAKE_PROMPT_AR);
      expect(greet.replyText).toContain('1) شراء ولا إيجار؟');
      expect(greet.replyText).toContain(SIERRA_PUBLIC_PHONE_DISPLAY);
      expect(greet.replyText).toContain(SIERRA_PUBLIC_SITE);

      const partialPrompt = buildStructuredArabicIntakePrompt({
        dealType: 'rent',
        compound: 'Mivida',
        bedrooms: 3,
      });
      expect(partialPrompt).not.toContain('الكمبوند أو المنطقة');
      expect(partialPrompt).toContain('حالة الفرش');
      expect(partialPrompt).toContain('الميزانية التقريبية');
    });
  });
});
