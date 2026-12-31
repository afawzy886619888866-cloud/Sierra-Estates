/**
 * Leila (ليلى) Line-2 Client Concierge Agent — Unified Memory Edition.
 *
 * Wired to `public.unified_memory` (scope: `client_memory`) via
 * `UnifiedMemoryAdapter` so Leila (`line-2`) and OpenClaw Role 2 share the
 * exact same client memory with zero `client_memory` PGRST205 404 errors.
 *
 * Guard compliance:
 * - R1: answers strictly from verified inventory rows (zero invented units/prices).
 * - R2/Owner Firewall: Owner_Phone is redacted 100% of the time; public contact
 *   is ONLY Ahmed Fawzy / Sierra Estates (`+20 113 389 2192` / `sierra-estates.net`).
 * - R51: uses `@sierra-estates/db` exclusively, never reads service-role env keys.
 */

import fs from 'node:fs';
import path from 'node:path';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import {
  LEILA_ADVISOR_NAME,
  LEILA_CLIENT_INTAKE_PROMPT_AR,
  LEILA_OBJECTION_PLAYBOOK,
  LEILA_PROMPT,
  LEILA_PUBLIC_PHONE,
  LEILA_PUBLIC_PHONE_DISPLAY,
  LEILA_PUBLIC_SITE,
} from '@/lib/prompts/leila';
import {
  ACTIVE_SUPABASE_REF,
  RETIRED_SUPABASE_REF,
  UnifiedMemoryAdapter,
  assertCanonicalSupabaseEnv,
} from '@/lib/openclaw/unified-memory-adapter';
import {
  collectSensitiveOwnerTokens,
  redactOwnerContactFromText,
} from '@/lib/openclaw/direct-owner-firewall';

const LEILA_ALLOWED_LINES = new Set(['line-2', '201133892192', '01133892192']);
const OWNER_OUTREACH_FORBIDDEN_LINES = new Set(['line-6', 'line-7']);

export interface LeilaCorpusProfile {
  loadedFromDisk: boolean;
  closerDealsCount: number;
  chatHistoryLines: number;
  egyptianToneMarkers: string[];
  objectionHints: Record<string, string>;
}

export interface LeilaConversationTurn {
  role: 'client' | 'leila' | 'openclaw';
  text: string;
  at: string;
}

export interface LeilaLeadPreferences {
  compound?: string;
  dealType?: 'rent' | 'sale';
  budgetMax?: number;
  bedrooms?: number;
  furnishing?: 'U' | 'S' | 'K' | 'F';
  areaSqm?: number;
  clientName?: string;
}

/**
 * Build a concise, structured Arabic client intake prompt asking only for
 * missing qualification facets (or the full 5-point intake card on greeting).
 */
export function buildStructuredArabicIntakePrompt(prefs: LeilaLeadPreferences): string {
  const missing: string[] = [];
  if (!prefs.dealType) missing.push('شراء ولا إيجار');
  if (!prefs.compound) missing.push('الكمبوند أو المنطقة المفضلة');
  if (prefs.bedrooms == null) missing.push('عدد الغرف المطلوب');
  if (!prefs.furnishing) missing.push('حالة الفرش (مفروش / نصف مفروش / بالمطبخ / غير مفروش)');
  if (!prefs.budgetMax) missing.push('الميزانية التقريبية');

  if (missing.length >= 4) {
    return LEILA_CLIENT_INTAKE_PROMPT_AR;
  }

  return [
    `أهلاً بحضرتك! استلمت تفاصيل طلبك المبدئية.`,
    `ممكن بس تأكدلي النقاط الناقصة دي علشان أجهزلك أدق ترشيحات متاحة:`,
    ...missing.map((item, idx) => `${idx + 1}) ${item}`),
    `التواصل الرسمي عبر Sierra Estates (${LEILA_PUBLIC_PHONE_DISPLAY} — ${LEILA_PUBLIC_SITE}).`,
  ].join('\n');
}

export interface LeilaClientMemory {
  phone: string;
  preferences: LeilaLeadPreferences;
  turns: LeilaConversationTurn[];
  lastCitedUnitCodes: string[];
  stage: 'greeting' | 'qualifying' | 'matching' | 'booking' | 'handoff';
  updatedAt: string;
}

export interface LeilaInventoryUnit {
  id: string;
  code: string;
  compound: string;
  dealType: 'rent' | 'sale';
  propertyType: string;
  price: number;
  areaSqm: number | null;
  bedrooms: number | null;
  status: string;
  publishStatus: string;
  hasVerifiedPhotos: boolean;
  photoCount: number;
  publicContactPhone: string;
  publicContactWebsite: string;
  publicAdvisorName: string;
}

export interface LeilaClientRequestRecord {
  clientPhone: string;
  clientName?: string;
  compound?: string;
  dealType?: 'rent' | 'sale';
  budgetMax?: number;
  bedrooms?: number;
  notes: string;
  source: 'leila-line2';
  createdAt: string;
}

export interface LeilaBookingRecord {
  clientPhone: string;
  clientName?: string;
  unitCode?: string;
  requestedTimeText: string;
  assignedAdvisor: string;
  publicPhone: string;
  createdAt: string;
}

export interface LeilaTelegramAlert {
  kind: 'viewing_booking' | 'edge_case_handoff';
  clientPhone: string;
  summary: string;
  unitCode?: string;
}

export interface LeilaDependencies {
  loadMemory: (phone: string) => Promise<LeilaClientMemory | null>;
  saveMemory: (memory: LeilaClientMemory) => Promise<void>;
  searchInventory: (prefs: LeilaLeadPreferences) => Promise<Array<Record<string, unknown>>>;
  saveClientRequest: (req: LeilaClientRequestRecord) => Promise<{ ok: boolean; id?: string }>;
  saveBooking: (booking: LeilaBookingRecord) => Promise<{ ok: boolean; id?: string }>;
  notifyAhmedTelegram: (alert: LeilaTelegramAlert) => Promise<{ sent: boolean }>;
}

export interface LeilaInboundEvent {
  sessionId: string;
  businessNumber?: string;
  clientPhone: string;
  clientName?: string;
  message: string;
}

export interface LeilaReplyResult {
  handled: boolean;
  rejectedReason?: string;
  skillUsed:
    | 'blocked_channel'
    | 'inventory_search'
    | 'lead_qualification'
    | 'viewing_booking'
    | 'telegram_handoff'
    | 'objection_handling';
  replyText: string;
  matchedUnits: LeilaInventoryUnit[];
  savedClientRequest: boolean;
  bookedViewing: boolean;
  handedOffToAhmed: boolean;
  memory: LeilaClientMemory | null;
  corpusLoaded: boolean;
}

let cachedCorpusProfile: LeilaCorpusProfile | null = null;

export function normalizeEgyptClientPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('01')) return `+2${digits}`;
  if (digits.length === 12 && digits.startsWith('201')) return `+${digits}`;
  if (digits.length === 10 && digits.startsWith('1')) return `+20${digits}`;
  return digits ? `+${digits}` : '';
}

/**
 * Channel Isolation Guard: Leila runs strictly on line-2 (public client phone).
 * NEVER runs on owner outreach lines (line-6, line-7).
 */
export function isLeilaAllowedChannel(sessionId?: string, businessNumber?: string): boolean {
  const s = String(sessionId || '').trim().toLowerCase();
  const bDigits = String(businessNumber || '').replace(/\D/g, '');
  if (OWNER_OUTREACH_FORBIDDEN_LINES.has(s)) return false;
  if (LEILA_ALLOWED_LINES.has(s)) return true;
  if (bDigits && (bDigits.endsWith('1133892192') || LEILA_ALLOWED_LINES.has(bDigits))) return true;
  return false;
}

export function loadLeilaCorpusProfile(repoRoot?: string): LeilaCorpusProfile {
  if (cachedCorpusProfile && !repoRoot) return cachedCorpusProfile;

  const root =
    repoRoot ||
    (fs.existsSync(path.join(process.cwd(), 'data', 'sierra-sales-closer-nlp-corpus.json'))
      ? process.cwd()
      : path.resolve(process.cwd(), '..', '..'));

  const corpusPath = path.join(root, 'data', 'sierra-sales-closer-nlp-corpus.json');
  const historyPath = path.join(
    root,
    'data',
    'customer-chat-history',
    'محادثات_العملاء_المحددة_المجمعة_للتدريب.txt',
  );

  let closerDealsCount = 0;
  let chatHistoryLines = 0;
  let loadedFromDisk = false;
  const markers = new Set<string>(['أهلاً بحضرتك', 'تحت أمرك', 'يا فندم', 'إن شاء الله']);

  try {
    if (fs.existsSync(corpusPath)) {
      const parsed = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
      if (parsed && parsed.deals && typeof parsed.deals === 'object') {
        closerDealsCount = Object.keys(parsed.deals).length;
        loadedFromDisk = true;
      }
    }
  } catch {
    // Graceful fallback when corpus is absent on Workers runtime
  }

  try {
    if (fs.existsSync(historyPath)) {
      const raw = fs.readFileSync(historyPath, 'utf8');
      chatHistoryLines = raw.split(/\r?\n/).length;
      if (raw.includes('معاينة')) markers.add('معاينة');
      if (raw.includes('التجمع')) markers.add('التجمع الخامس');
      if (raw.includes('كمبوند')) markers.add('كمبوند');
      loadedFromDisk = true;
    }
  } catch {
    // Graceful fallback
  }

  const profile: LeilaCorpusProfile = {
    loadedFromDisk,
    closerDealsCount,
    chatHistoryLines,
    egyptianToneMarkers: [...markers],
    objectionHints: { ...LEILA_OBJECTION_PLAYBOOK },
  };
  if (!repoRoot) cachedCorpusProfile = profile;
  return profile;
}

export function sanitizePublicUnit(raw: Record<string, unknown>): LeilaInventoryUnit {
  const photos = Array.isArray(raw.images)
    ? raw.images.filter(Boolean)
    : Array.isArray(raw.photos)
      ? raw.photos.filter(Boolean)
      : [];
  const rawData = (raw.raw_data && typeof raw.raw_data === 'object' ? raw.raw_data : {}) as Record<string, unknown>;
  const driveStatus = String(rawData.drive_media_status || raw.drive_media_status || '').toUpperCase();
  const hasVerifiedPhotos =
    photos.length > 0 ||
    driveStatus === 'VERIFIED_PHOTOS' ||
    Boolean(raw.has_verified_photos) ||
    Boolean(raw.media_verified);

  return {
    id: String(raw.id || ''),
    code: String(raw.code || raw.unit_code || raw.id || 'N/A'),
    compound: String(raw.compound || raw.location || ''),
    dealType: String(raw.deal_type || 'sale').toLowerCase() === 'rent' ? 'rent' : 'sale',
    propertyType: String(raw.property_type || ''),
    price: Number(raw.price || 0) || 0,
    areaSqm: raw.area_sqm != null ? Number(raw.area_sqm) || null : null,
    bedrooms: raw.bedrooms != null ? Number(raw.bedrooms) || null : null,
    status: String(raw.status || 'available'),
    publishStatus: String(raw.publish_status || 'PUBLISHABLE'),
    hasVerifiedPhotos,
    photoCount: photos.length,
    publicContactPhone: LEILA_PUBLIC_PHONE_DISPLAY,
    publicContactWebsite: LEILA_PUBLIC_SITE,
    publicAdvisorName: LEILA_ADVISOR_NAME,
  };
}

export function redactOwnerPhonesFromText(text: string, ownerPhones: string[]): string {
  return redactOwnerContactFromText(text, ownerPhones);
}

const KNOWN_COMPOUNDS: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /hyde\s*park|هايد\s*بارك/i, canonical: 'Hyde Park' },
  { pattern: /mountain\s*view|ماونتن\s*فيو|icity|اي\s*سيتي|آي\s*سيتي/i, canonical: 'Mountain View iCity' },
  { pattern: /mivida|ميفيدا/i, canonical: 'Mivida' },
  { pattern: /madinaty|مدينتي|مدينتى/i, canonical: 'Madinaty' },
  { pattern: /rehab|الرحاب|رحاب/i, canonical: 'Al Rehab' },
  { pattern: /palm\s*hills|بالم\s*هيلز/i, canonical: 'Palm Hills New Cairo' },
  { pattern: /villette|فيليت/i, canonical: 'Villette' },
  { pattern: /eastown|ايست\s*تاون|إيست\s*تاون/i, canonical: 'Eastown' },
  { pattern: /taj\s*city|تاج\s*سيتي/i, canonical: 'Taj City' },
  { pattern: /sarai|سراي|سراى/i, canonical: 'Sarai' },
  { pattern: /katameya|قطامية|القطامية/i, canonical: 'Katameya Heights' },
  { pattern: /stone\s*residence|ستون\s*ريزيدنس/i, canonical: 'Stone Residence' },
];

export function extractLeadPreferences(message: string, existing: LeilaLeadPreferences = {}): LeilaLeadPreferences {
  const next: LeilaLeadPreferences = { ...existing };
  const text = String(message || '');

  for (const c of KNOWN_COMPOUNDS) {
    if (c.pattern.test(text)) {
      next.compound = c.canonical;
      break;
    }
  }

  if (/ايجار|إيجار|للايجار|للإيجار|\brent\b|\brental\b/i.test(text)) {
    next.dealType = 'rent';
  } else if (/بيع|للبيع|شراء|تمليك|\bsale\b|\bbuy\b/i.test(text)) {
    next.dealType = 'sale';
  }

  const bedMatch = text.match(/(\d)\s*(?:غرف|غرفة|نوم|bed|beds|br\b|bedrooms?)/i);
  if (bedMatch) {
    const b = Number(bedMatch[1]);
    if (b >= 1 && b <= 8) next.bedrooms = b;
  }

  const millionMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:مليون|m\b|million)/i);
  const thousandMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:الف|ألف|k\b|thousand)/i);
  if (millionMatch) {
    next.budgetMax = Math.round(Number(millionMatch[1]) * 1_000_000);
  } else if (thousandMatch) {
    next.budgetMax = Math.round(Number(thousandMatch[1]) * 1_000);
  } else {
    const plainNum = text.match(/(?:ميزانية|budget|بحد\s*اقصى|بحد\s*أقصى|في\s*حدود|حوالي)\s*[^\d]{0,8}(\d[\d,]{3,9})/i);
    if (plainNum) {
      const parsed = Number(plainNum[1].replace(/,/g, ''));
      if (Number.isFinite(parsed) && parsed >= 5_000) next.budgetMax = parsed;
    }
  }

  const areaMatch = text.match(/(\d{2,4})\s*(?:متر|م2|sqm|m2)/i);
  if (areaMatch) {
    next.areaSqm = Number(areaMatch[1]);
  }

  return next;
}

export function detectEdgeCaseHandoff(message: string): { isEdgeCase: boolean; reason: string } {
  const text = String(message || '');
  if (/شكوى|مشكلة\s*كبيرة|نصب|محامي|محامى|قانوني|عقد\s*مخالف|complaint|legal|lawyer|dispute|scam/i.test(text)) {
    return { isEdgeCase: true, reason: 'legal_or_complaint' };
  }
  if (/اكلم\s*احمد|أكلم\s*أحمد|المدير|حد\s*مسؤول|بشري|انسان|إنسان|speak\s*to\s*ahmed|human|manager/i.test(text)) {
    return { isEdgeCase: true, reason: 'explicit_human_request' };
  }
  if (/تخفيض\s*خاص|عمولة\s*صفر|بدون\s*عمولة\s*خالص|custom\s*commission|zero\s*commission/i.test(text)) {
    return { isEdgeCase: true, reason: 'special_commercial_negotiation' };
  }
  return { isEdgeCase: false, reason: '' };
}

export function detectViewingOrCallbackIntent(message: string): boolean {
  return /معاينة|معاينه|أشوف\s*الشقة|اشوف\s*الشقة|أشوف\s*الوحدة|اشوف\s*الوحدة|حجز\s*موعد|موعد\s*معاينة|اتصل\s*بي|كلمني|كلمنى|مكالمة|viewing|visit|schedule|callback|call\s*me/i.test(
    String(message || ''),
  );
}

export function detectObjection(message: string): keyof typeof LEILA_OBJECTION_PLAYBOOK | null {
  const text = String(message || '');
  if (/غالي|غالى|سعره\s*عالي|مرتفع|expensive|overpriced|too\s*high/i.test(text)) return 'priceHigh';
  if (/رقم\s*المالك|تليفون\s*المالك|المالك\s*مباشرة|owner\s*phone|owner\s*number/i.test(text)) return 'wantsOwnerDirect';
  if (/العمولة|عموله|commission/i.test(text)) return 'commissionQuestion';
  if (/هفكر|أسأل\s*مراتي|استشير|الأسرة|family|think\s*about/i.test(text)) return 'thinkingWithFamily';
  return null;
}

/**
 * Default live dependencies targeting `public.unified_memory` (scope: `client_memory`)
 * and `public.listings` via `@sierra-estates/db` on canonical project `tyubilswpgmyjiaiyogh`.
 */
export function createSupabaseLeilaDependencies(
  memoryAdapter: UnifiedMemoryAdapter = new UnifiedMemoryAdapter(),
): LeilaDependencies {
  assertCanonicalSupabaseEnv();

  const getSb = () => (isSupabaseAdminConfigured() ? getSupabaseAdmin() : null);

  return {
    async loadMemory(phone: string) {
      return memoryAdapter.readClientMemory<LeilaClientMemory>(phone);
    },

    async saveMemory(memory: LeilaClientMemory) {
      await memoryAdapter.writeClientMemory(memory.phone, memory, 'leila-line2');
    },

    async searchInventory(prefs: LeilaLeadPreferences) {
      const sb = getSb();
      if (!sb) return [];

      let query = sb
        .from('listings')
        .select('id,code,unit_code,compound,deal_type,property_type,price,area_sqm,bedrooms,status,publish_status,images,raw_data,owner_phone,owner_name')
        .eq('status', 'available')
        .limit(25);

      if (prefs.dealType) query = query.eq('deal_type', prefs.dealType);
      if (prefs.compound) query = query.ilike('compound', `%${prefs.compound}%`);
      if (prefs.budgetMax) query = query.lte('price', Math.round(prefs.budgetMax * 1.15));
      if (prefs.bedrooms) query = query.gte('bedrooms', prefs.bedrooms);

      const { data, error } = await query;
      if (error || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },

    async saveClientRequest(req: LeilaClientRequestRecord) {
      const sb = getSb();
      if (!sb) return { ok: false };
      const { data, error } = await sb
        .from('client_requests')
        .insert({
          client_phone: req.clientPhone,
          client_name: req.clientName || 'WhatsApp Client',
          compound: req.compound || null,
          deal_type: req.dealType || null,
          budget_max: req.budgetMax || null,
          bedrooms: req.bedrooms || null,
          notes: req.notes,
          source: req.source,
          status: 'new',
          created_at: req.createdAt,
        })
        .select('id')
        .maybeSingle();
      if (error) return { ok: false };
      return { ok: true, id: typeof data?.id === 'string' ? data.id : undefined };
    },

    async saveBooking(booking: LeilaBookingRecord) {
      const sb = getSb();
      if (!sb) return { ok: false };
      const { data, error } = await sb
        .from('client_requests')
        .insert({
          client_phone: booking.clientPhone,
          client_name: booking.clientName || 'WhatsApp Client',
          notes: `VIEWING/CALLBACK BOOKING -> ${booking.assignedAdvisor} | Unit: ${booking.unitCode || 'TBD'} | Time: ${booking.requestedTimeText}`,
          source: 'leila-line2-booking',
          status: 'viewing_requested',
          created_at: booking.createdAt,
        })
        .select('id')
        .maybeSingle();
      if (error) return { ok: false };
      return { ok: true, id: typeof data?.id === 'string' ? data.id : undefined };
    },

    async notifyAhmedTelegram(alert: LeilaTelegramAlert) {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID;
      if (!token || !chatId) return { sent: false };
      const title =
        alert.kind === 'viewing_booking'
          ? '📅 <b>Leila (line-2) — Viewing / Callback Booking</b>'
          : '🤝 <b>Leila (line-2) — Edge-Case Handoff to Ahmed</b>';
      const text = [
        title,
        `<b>Client:</b> ${alert.clientPhone}`,
        alert.unitCode ? `<b>Unit:</b> ${alert.unitCode}` : '',
        `<b>Summary:</b> ${alert.summary.replace(/[<>&]/g, '')}`,
      ]
        .filter(Boolean)
        .join('\n');
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
      });
      return { sent: res.ok };
    },
  };
}

/**
 * Main Leila (ليلى) orchestrator on line-2.
 */
export async function handleLeilaLine2Message(
  event: LeilaInboundEvent,
  deps: LeilaDependencies = createSupabaseLeilaDependencies(),
): Promise<LeilaReplyResult> {
  const corpus = loadLeilaCorpusProfile();

  if (!isLeilaAllowedChannel(event.sessionId, event.businessNumber)) {
    return {
      handled: false,
      rejectedReason: `channel_isolation_blocked:${event.sessionId}`,
      skillUsed: 'blocked_channel',
      replyText: '',
      matchedUnits: [],
      savedClientRequest: false,
      bookedViewing: false,
      handedOffToAhmed: false,
      memory: null,
      corpusLoaded: corpus.loadedFromDisk,
    };
  }

  const nowIso = new Date().toISOString();
  const clientPhone = normalizeEgyptClientPhone(event.clientPhone) || event.clientPhone;
  const prevMem = (await deps.loadMemory(clientPhone)) || {
    phone: clientPhone,
    preferences: {},
    turns: [],
    lastCitedUnitCodes: [],
    stage: 'greeting' as const,
    updatedAt: nowIso,
  };

  const mergedPrefs = extractLeadPreferences(event.message, {
    ...prevMem.preferences,
    ...(event.clientName ? { clientName: event.clientName } : {}),
  });

  const nextTurns: LeilaConversationTurn[] = [
    ...prevMem.turns.slice(-18),
    { role: 'client', text: event.message, at: nowIso },
  ];

  // Skill (d): Graceful handoff to Ahmed on Telegram for edge cases
  const edge = detectEdgeCaseHandoff(event.message);
  if (edge.isEdgeCase) {
    await deps.notifyAhmedTelegram({
      kind: 'edge_case_handoff',
      clientPhone,
      unitCode: prevMem.lastCitedUnitCodes[0],
      summary: `Reason=${edge.reason} | Message="${event.message.slice(0, 280)}"`,
    });
    const replyText =
      `أهلاً بحضرتك، فاهمة طلبك كويس جداً. حوّلت رسالتك فوراً لأ/ ${LEILA_ADVISOR_NAME} وهيتواصل مع حضرتك بنفسه من رقمنا الرسمي ${LEILA_PUBLIC_PHONE_DISPLAY} (${LEILA_PUBLIC_SITE}) في أقرب وقت علشان يتابع معاك كل التفاصيل.`;
    const updatedMemory: LeilaClientMemory = {
      phone: clientPhone,
      preferences: mergedPrefs,
      turns: [...nextTurns, { role: 'leila', text: replyText, at: nowIso }],
      lastCitedUnitCodes: prevMem.lastCitedUnitCodes,
      stage: 'handoff',
      updatedAt: nowIso,
    };
    await deps.saveMemory(updatedMemory);
    return {
      handled: true,
      skillUsed: 'telegram_handoff',
      replyText,
      matchedUnits: [],
      savedClientRequest: false,
      bookedViewing: false,
      handedOffToAhmed: true,
      memory: updatedMemory,
      corpusLoaded: corpus.loadedFromDisk,
    };
  }

  // Skill (c): Viewing / callback booking routed to Ahmed Fawzy
  if (detectViewingOrCallbackIntent(event.message)) {
    const explicitCodeMatch = event.message.match(/\b(SE-[A-Z0-9-]{4,}|[A-Z]{2,5}-[A-Z0-9]{2,}-[A-Z0-9.-]{2,})\b/i);
    const unitCode = explicitCodeMatch ? explicitCodeMatch[1].toUpperCase() : prevMem.lastCitedUnitCodes[0];
    const booking: LeilaBookingRecord = {
      clientPhone,
      clientName: mergedPrefs.clientName,
      unitCode,
      requestedTimeText: event.message.slice(0, 200),
      assignedAdvisor: LEILA_ADVISOR_NAME,
      publicPhone: LEILA_PUBLIC_PHONE,
      createdAt: nowIso,
    };
    await deps.saveBooking(booking);
    await deps.notifyAhmedTelegram({
      kind: 'viewing_booking',
      clientPhone,
      unitCode,
      summary: `Requested viewing/callback: "${event.message.slice(0, 220)}"`,
    });
    const unitPart = unitCode ? ` للوحدة كود ${unitCode}` : '';
    const replyText =
      `تم تسجيل طلب المعاينة${unitPart} بنجاح يا فندم. أ/ ${LEILA_ADVISOR_NAME} هيتواصل مع حضرتك مباشرة من رقمنا الرسمي ${LEILA_PUBLIC_PHONE_DISPLAY} (${LEILA_PUBLIC_SITE}) لتأكيد الموعد المناسب.`;
    const updatedMemory: LeilaClientMemory = {
      phone: clientPhone,
      preferences: mergedPrefs,
      turns: [...nextTurns, { role: 'leila', text: replyText, at: nowIso }],
      lastCitedUnitCodes: unitCode ? [unitCode, ...prevMem.lastCitedUnitCodes.filter((c) => c !== unitCode)] : prevMem.lastCitedUnitCodes,
      stage: 'booking',
      updatedAt: nowIso,
    };
    await deps.saveMemory(updatedMemory);
    return {
      handled: true,
      skillUsed: 'viewing_booking',
      replyText,
      matchedUnits: [],
      savedClientRequest: false,
      bookedViewing: true,
      handedOffToAhmed: false,
      memory: updatedMemory,
      corpusLoaded: corpus.loadedFromDisk,
    };
  }

  // Objection handling
  const objection = detectObjection(event.message);
  if (objection) {
    const replyText = LEILA_OBJECTION_PLAYBOOK[objection];
    const updatedMemory: LeilaClientMemory = {
      phone: clientPhone,
      preferences: mergedPrefs,
      turns: [...nextTurns, { role: 'leila', text: replyText, at: nowIso }],
      lastCitedUnitCodes: prevMem.lastCitedUnitCodes,
      stage: prevMem.stage === 'greeting' ? 'qualifying' : prevMem.stage,
      updatedAt: nowIso,
    };
    await deps.saveMemory(updatedMemory);
    return {
      handled: true,
      skillUsed: 'objection_handling',
      replyText,
      matchedUnits: [],
      savedClientRequest: false,
      bookedViewing: false,
      handedOffToAhmed: false,
      memory: updatedMemory,
      corpusLoaded: corpus.loadedFromDisk,
    };
  }

  // Skill (a) & (b): Live inventory search + Lead qualification
  const hasSearchCriteria = Boolean(
    mergedPrefs.compound || mergedPrefs.dealType || mergedPrefs.budgetMax || mergedPrefs.bedrooms,
  );
  let savedClientRequest = false;
  let matchedUnits: LeilaInventoryUnit[] = [];
  const sensitivePhones: string[] = [];
  const sensitiveNames: string[] = [];

  if (hasSearchCriteria) {
    const rawUnits = await deps.searchInventory(mergedPrefs);
    for (const r of rawUnits) {
      const tokens = collectSensitiveOwnerTokens(r);
      sensitivePhones.push(...tokens.phones);
      sensitiveNames.push(...tokens.names);
    }

    matchedUnits = rawUnits
      .filter((r) => String(r.status || 'available').toLowerCase() === 'available')
      .map(sanitizePublicUnit)
      .sort((a, b) => {
        if (a.hasVerifiedPhotos !== b.hasVerifiedPhotos) return a.hasVerifiedPhotos ? -1 : 1;
        if (a.photoCount !== b.photoCount) return b.photoCount - a.photoCount;
        return a.price - b.price;
      })
      .slice(0, 3);

    const facetCount = [
      mergedPrefs.compound,
      mergedPrefs.dealType,
      mergedPrefs.budgetMax,
      mergedPrefs.bedrooms,
    ].filter(Boolean).length;
    if (facetCount >= 2) {
      const reqRes = await deps.saveClientRequest({
        clientPhone,
        clientName: mergedPrefs.clientName,
        compound: mergedPrefs.compound,
        dealType: mergedPrefs.dealType,
        budgetMax: mergedPrefs.budgetMax,
        bedrooms: mergedPrefs.bedrooms,
        notes: event.message.slice(0, 400),
        source: 'leila-line2',
        createdAt: nowIso,
      });
      savedClientRequest = Boolean(reqRes.ok);
    }
  }

  let replyText: string;
  let skillUsed: LeilaReplyResult['skillUsed'];
  let stage: LeilaClientMemory['stage'] = 'qualifying';

  if (matchedUnits.length > 0) {
    skillUsed = 'inventory_search';
    stage = 'matching';
    const lines = matchedUnits.map((u, idx) => {
      const photoBadge = u.hasVerifiedPhotos ? '📸 صور موثقة' : '⏳ صور قيد التجهيز';
      const priceText = u.price > 0 ? `${u.price.toLocaleString('en-US')} جنيه` : 'السعر عند الطلب';
      const areaText = u.areaSqm ? `${u.areaSqm}م` : '';
      const bedText = u.bedrooms ? `${u.bedrooms} غرف` : '';
      const specs = [u.propertyType, areaText, bedText].filter(Boolean).join(' • ');
      return `${idx + 1}) كود ${u.code} — ${u.compound} (${specs}) — ${priceText} [${photoBadge}]`;
    });
    replyText = [
      `أهلاً بحضرتك! دي أنسب الوحدات المتاحة حالياً (بدأنا بالوحدات الموثقة بالصور):`,
      ...lines,
      `لو في وحدة عجبت حضرتك ابعتلي كودها نرتب المعاينة فوراً مع أ/ ${LEILA_ADVISOR_NAME} (${LEILA_PUBLIC_PHONE_DISPLAY} — ${LEILA_PUBLIC_SITE}).`,
    ].join('\n');
  } else if (hasSearchCriteria) {
    skillUsed = 'lead_qualification';
    stage = 'qualifying';
    const savedNote = savedClientRequest ? ' (تم تسجيل طلبك في قائمة المتابعة)' : '';
    replyText = `${buildStructuredArabicIntakePrompt(mergedPrefs)}${savedNote}`;
  } else {
    skillUsed = 'lead_qualification';
    stage = 'greeting';
    replyText = LEILA_CLIENT_INTAKE_PROMPT_AR;
  }

  replyText = redactOwnerContactFromText(replyText, sensitivePhones, sensitiveNames);

  const updatedMemory: LeilaClientMemory = {
    phone: clientPhone,
    preferences: mergedPrefs,
    turns: [...nextTurns, { role: 'leila', text: replyText, at: nowIso }],
    lastCitedUnitCodes:
      matchedUnits.length > 0 ? matchedUnits.map((u) => u.code) : prevMem.lastCitedUnitCodes,
    stage,
    updatedAt: nowIso,
  };
  await deps.saveMemory(updatedMemory);

  return {
    handled: true,
    skillUsed,
    replyText,
    matchedUnits,
    savedClientRequest,
    bookedViewing: false,
    handedOffToAhmed: false,
    memory: updatedMemory,
    corpusLoaded: corpus.loadedFromDisk,
  };
}

export { LEILA_PROMPT, LEILA_CLIENT_INTAKE_PROMPT_AR, ACTIVE_SUPABASE_REF, RETIRED_SUPABASE_REF };
