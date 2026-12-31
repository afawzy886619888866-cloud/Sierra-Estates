import { SiteConfig } from '@/lib/config';
import fs from 'node:fs';
import path from 'node:path';
import {
  LEILA_ADVISOR_NAME,
  LEILA_CLIENT_INTAKE_PROMPT_AR,
  LEILA_OBJECTION_PLAYBOOK,
  LEILA_PROMPT,
  LEILA_PUBLIC_PHONE,
  LEILA_PUBLIC_PHONE_DISPLAY,
  LEILA_PUBLIC_SITE,
} from '@/lib/prompts/leila';
import { isSupabaseStorageUrl, rewriteToR2PublicUrl } from '@/lib/media/r2-media';
import { classifyClientIntent, extractIntakeFastTier } from '@/lib/server/leila-fast-tier';
import { sanitizeOutboundText } from '@/lib/server/outbound-privacy-firewall';

// Re-exported because callers and tests take the intake prompt from this module (main's contract).
export { LEILA_CLIENT_INTAKE_PROMPT_AR };

/**
 * Sierra Estates — Line-2 Live Client Concierge
 * Leila + OpenClaw Primary/Fallback Failover sharing Supabase `public.client_memory`.
 *
 * Channel Isolation:
 *   - Strictly `line-2` (public phone `01133892192`).
 *   - Owner outreach lines (`line-6`, `line-7`) are HARD-BLOCKED for BOTH Leila and OpenClaw.
 *
 * Active DB: `tyubilswpgmyjiaiyogh` ONLY (text/JSON + `client_memory` — zero images in Supabase Storage).
 */

export const ACTIVE_SUPABASE_REF = 'tyubilswpgmyjiaiyogh';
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
  /** Furnishing state, as main's structured intake reads it (U/S/K/F). */
  furnishing?: 'U' | 'S' | 'K' | 'F';
  areaSqm?: number;
  clientName?: string;
}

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
  channelLine?: 'line-2';
  activeAgent?: 'leila' | 'openclaw';
  preferences: LeilaLeadPreferences;
  turns: LeilaConversationTurn[];
  lastCitedUnitCodes: string[];
  stage: 'greeting' | 'qualifying' | 'matching' | 'booking' | 'handoff';
  handoffReason?: string | null;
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
  r2Photos: string[];
  publicContactPhone: string;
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
  source: 'leila-line2' | 'openclaw-line2';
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
  callOpenClaw?: (input: {
    event: LeilaInboundEvent;
    memory: LeilaClientMemory;
    matchedUnits: LeilaInventoryUnit[];
  }) => Promise<{ ok: boolean; replyText?: string; error?: string }>;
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
  activeAgent?: 'leila' | 'openclaw';
  failoverTriggered?: boolean;
  skillUsed:
    | 'blocked_channel'
    | 'inventory_search'
    | 'lead_qualification'
    | 'viewing_booking'
    | 'telegram_handoff'
    | 'objection_handling'
    | 'openclaw_concierge';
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
  } catch { /* fallback */ }

  try {
    if (fs.existsSync(historyPath)) {
      const raw = fs.readFileSync(historyPath, 'utf8');
      chatHistoryLines = raw.split(/\r?\n/).length;
      if (raw.includes('معاينة')) markers.add('معاينة');
      if (raw.includes('التجمع')) markers.add('التجمع الخامس');
      if (raw.includes('كمبوند')) markers.add('كمبوند');
      loadedFromDisk = true;
    }
  } catch { /* fallback */ }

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
  const rawPhotos = Array.isArray(raw.images)
    ? raw.images.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : Array.isArray(raw.photos)
      ? raw.photos.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];
  const r2Photos = rawPhotos
    .map((u) => rewriteToR2PublicUrl(u))
    .filter((u): u is string => Boolean(u) && !isSupabaseStorageUrl(u));

  const rawData = (raw.raw_data && typeof raw.raw_data === 'object' ? raw.raw_data : {}) as Record<string, unknown>;
  const driveStatus = String(rawData.drive_media_status || raw.drive_media_status || '').toUpperCase();
  const hasVerifiedPhotos =
    r2Photos.length > 0 ||
    driveStatus.includes('VERIFIED') ||
    Boolean(raw.has_verified_photos) ||
    Boolean(raw.media_verified);

  return {
    id: String(raw.id || ''),
    code: String(raw.code || raw.unit_code || raw.id || 'N/A'),
    compound: String(raw.compound || raw.location || ''),
    dealType: String(raw.deal_type || 'sale').toLowerCase() === 'rent' ? 'rent' : 'sale',
    propertyType: String(raw.property_type || 'apartment'),
    price: Number(raw.price || 0) || 0,
    areaSqm: raw.area_sqm != null ? Number(raw.area_sqm) || null : null,
    bedrooms: raw.bedrooms != null ? Number(raw.bedrooms) || null : null,
    status: String(raw.status || 'available'),
    publishStatus: String(raw.publish_status || 'PUBLISHABLE'),
    hasVerifiedPhotos,
    photoCount: r2Photos.length,
    r2Photos,
    publicContactPhone: LEILA_PUBLIC_PHONE,
    publicAdvisorName: LEILA_ADVISOR_NAME,
  };
}

export function redactOwnerPhonesFromText(text: string, ownerPhones: string[] = []): string {
  let out = String(text || '');
  for (const rawPhone of ownerPhones) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits || digits.endsWith('1133892192')) continue;
    const tail10 = digits.slice(-10);
    const local11 = `0${tail10}`;
    for (const variant of [rawPhone, digits, `+${digits}`, local11, tail10]) {
      if (variant && variant.length >= 9) out = out.split(variant).join(LEILA_PUBLIC_PHONE);
    }
  }
  return out.replace(/(?:\+?20|0020|0)?[\s-]?1[0125](?:[\s-]?\d){8}/g, (match) =>
    match.replace(/\D/g, '').endsWith('1133892192') ? match : LEILA_PUBLIC_PHONE,
  );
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
  if (/ايجار|إيجار|للايجار|للإيجار|\brent\b|\brental\b/i.test(text)) next.dealType = 'rent';
  else if (/بيع|للبيع|شراء|تمليك|\bsale\b|\bbuy\b/i.test(text)) next.dealType = 'sale';

  const bedMatch = text.match(/(\d)\s*(?:غرف|غرفة|نوم|bed|beds|br\b|bedrooms?)/i);
  if (bedMatch) {
    const b = Number(bedMatch[1]);
    if (b >= 1 && b <= 8) next.bedrooms = b;
  }
  const millionMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:مليون|m\b|million)/i);
  const thousandMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:الف|ألف|k\b|thousand)/i);
  if (millionMatch) next.budgetMax = Math.round(Number(millionMatch[1]) * 1_000_000);
  else if (thousandMatch) next.budgetMax = Math.round(Number(thousandMatch[1]) * 1_000);
  else {
    const plainNum = text.match(/(?:ميزانية|budget|بحد\s*اقصى|بحد\s*أقصى|في\s*حدود|حوالي)\s*[^\d]{0,8}(\d[\d,]{3,9})/i);
    if (plainNum) {
      const parsed = Number(plainNum[1].replace(/,/g, ''));
      if (Number.isFinite(parsed) && parsed >= 5_000) next.budgetMax = parsed;
    }
  }
  const areaMatch = text.match(/(\d{2,4})\s*(?:متر|م2|sqm|m2)/i);
  if (areaMatch) next.areaSqm = Number(areaMatch[1]);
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
  return /معاينة|موعد|ميعاد|أشوفها|اشوفها|أزور|ازور|اتصل\s*بي|كلمني|كلمنى|مكالمة|viewing|visit|schedule|callback|call\s*me/i.test(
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
 * Assert that a Supabase URL strictly targets active project `tyubilswpgmyjiaiyogh`.
 */
export function assertCanonicalSupabaseUrl(rawUrl: string): string {
  const url = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!url) return '';
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith('.supabase.co') && !host.startsWith(`${ACTIVE_SUPABASE_REF}.`)) {
      throw new Error(
        `[leila-line2] Refusing non-canonical Supabase project (${host}). Active project is ${ACTIVE_SUPABASE_REF}.`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('non-canonical')) throw err;
  }
  return url;
}

/**
 * Default Supabase REST dependencies targeting active project `tyubilswpgmyjiaiyogh`
 * and shared `public.client_memory` table.
 */
export function createSupabaseLeilaDependencies(): LeilaDependencies {
  const rawUrl = assertCanonicalSupabaseUrl(
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '',
  );
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };

  return {
    async loadMemory(phone: string) {
      if (!rawUrl || !key) return null;
      const res = await fetch(
        `${rawUrl}/rest/v1/client_memory?client_phone=eq.${encodeURIComponent(phone)}&select=client_phone,channel_line,active_agent,stage,preferences,turns,last_cited_unit_codes,handoff_reason,updated_at&limit=1`,
        { headers },
      );
      if (!res.ok) return null;
      const rows = (await res.json()) as Array<{
        client_phone?: string;
        channel_line?: 'line-2';
        active_agent?: 'leila' | 'openclaw';
        stage?: LeilaClientMemory['stage'];
        preferences?: LeilaLeadPreferences;
        turns?: LeilaConversationTurn[];
        last_cited_unit_codes?: string[];
        handoff_reason?: string | null;
        updated_at?: string;
      }>;
      const r = rows[0];
      if (!r) return null;
      return {
        phone: r.client_phone || phone,
        channelLine: 'line-2',
        activeAgent: r.active_agent || 'leila',
        stage: r.stage || 'greeting',
        preferences: r.preferences || {},
        turns: Array.isArray(r.turns) ? r.turns : [],
        lastCitedUnitCodes: Array.isArray(r.last_cited_unit_codes) ? r.last_cited_unit_codes : [],
        handoffReason: r.handoff_reason ?? null,
        updatedAt: r.updated_at || new Date().toISOString(),
      };
    },

    async saveMemory(memory: LeilaClientMemory) {
      if (!rawUrl || !key) return;
      await fetch(`${rawUrl}/rest/v1/client_memory?on_conflict=client_phone`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          client_phone: memory.phone,
          channel_line: 'line-2',
          client_name: memory.preferences.clientName || null,
          active_agent: memory.activeAgent || 'leila',
          stage: memory.stage,
          preferences: memory.preferences,
          turns: memory.turns,
          last_cited_unit_codes: memory.lastCitedUnitCodes,
          handoff_reason: memory.handoffReason || null,
          updated_at: memory.updatedAt,
        }),
      });
    },

    async searchInventory(prefs: LeilaLeadPreferences) {
      if (!rawUrl || !key) return [];
      const params = new URLSearchParams({
        select: 'id,code,unit_code,compound,deal_type,property_type,price,area_sqm,bedrooms,status,publish_status,images,raw_data',
        // The same gate the public site applies (2026-12-31). Measured on the live
        // project: `status=eq.available` matches 308 rows and NONE of them is
        // PUBLISHABLE, while the public gate is status='active' AND
        // publish_status='PUBLISHABLE' (11,634 rows). Asking for 'available' was a
        // status vocabulary no row uses, so this query answered with rows the site
        // refuses to publish - a code whose /u/ page 404s.
        status: 'eq.active',
        publish_status: 'eq.PUBLISHABLE',
        limit: '25',
      });
      if (prefs.dealType) params.set('deal_type', `eq.${prefs.dealType}`);
      if (prefs.compound) params.set('compound', `ilike.*${prefs.compound}*`);
      if (prefs.budgetMax) params.set('price', `lte.${Math.round(prefs.budgetMax * 1.15)}`);
      if (prefs.bedrooms) params.set('bedrooms', `gte.${prefs.bedrooms}`);
      const res = await fetch(`${rawUrl}/rest/v1/listings?${params.toString()}`, { headers });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    },

    async saveClientRequest(req: LeilaClientRequestRecord) {
      if (!rawUrl || !key) return { ok: false };
      const res = await fetch(`${rawUrl}/rest/v1/client_requests`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({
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
        }),
      });
      if (!res.ok) return { ok: false };
      const rows = (await res.json().catch(() => [])) as Array<{ id?: string }>;
      return { ok: true, id: rows[0]?.id };
    },

    async saveBooking(booking: LeilaBookingRecord) {
      if (!rawUrl || !key) return { ok: false };
      const res = await fetch(`${rawUrl}/rest/v1/client_requests`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          client_phone: booking.clientPhone,
          client_name: booking.clientName || 'WhatsApp Client',
          notes: `VIEWING/CALLBACK BOOKING -> ${booking.assignedAdvisor} | Unit: ${booking.unitCode || 'TBD'} | Time: ${booking.requestedTimeText}`,
          source: 'leila-line2-booking',
          status: 'viewing_requested',
          created_at: booking.createdAt,
        }),
      });
      if (!res.ok) return { ok: false };
      const rows = (await res.json().catch(() => [])) as Array<{ id?: string }>;
      return { ok: true, id: rows[0]?.id };
    },

    async notifyAhmedTelegram(alert: LeilaTelegramAlert) {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID;
      if (!token || !chatId) return { sent: false };
      const title =
        alert.kind === 'viewing_booking'
          ? '📅 <b>Line-2 Concierge — Viewing / Callback Booking</b>'
          : '🤝 <b>Line-2 Concierge — Edge-Case Handoff to Ahmed</b>';
      const text = [
        title,
        `<b>Client:</b> ${alert.clientPhone}`,
        alert.unitCode ? `<b>Unit:</b> ${alert.unitCode}` : '',
        `<b>Summary:</b> ${alert.summary.replace(/[<>&]/g, '')}`,
      ].filter(Boolean).join('\n');
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
      });
      return { sent: res.ok };
    },

    async callOpenClaw({ event, memory, matchedUnits }) {
      const baseUrl = (process.env.OPENCLAW_BASE_URL || '').trim().replace(/\/+$/, '');
      const token = (process.env.OPENCLAW_TOKEN || '').trim();
      if (!baseUrl || !token) {
        return { ok: false, error: 'openclaw_unconfigured' };
      }
      try {
        const res = await fetch(`${baseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'sierra-concierge',
            messages: [
              { role: 'system', content: LEILA_PROMPT.system },
              {
                role: 'user',
                content: JSON.stringify({
                  message: event.message,
                  preferences: memory.preferences,
                  matchedUnits: matchedUnits.map((u) => ({
                    code: u.code,
                    compound: u.compound,
                    price: u.price,
                    areaSqm: u.areaSqm,
                    bedrooms: u.bedrooms,
                    r2Photos: u.r2Photos,
                  })),
                }),
              },
            ],
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return { ok: false, error: `openclaw_http_${res.status}` };
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const replyText = data?.choices?.[0]?.message?.content?.trim();
        if (!replyText) return { ok: false, error: 'openclaw_empty_reply' };
        return { ok: true, replyText };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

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
    channelLine: 'line-2' as const,
    activeAgent: 'leila' as const,
    preferences: {},
    turns: [],
    lastCitedUnitCodes: [],
    stage: 'greeting' as const,
    updatedAt: nowIso,
  };

  const rulePrefs = extractLeadPreferences(event.message, {
    ...prevMem.preferences,
    ...(event.clientName ? { clientName: event.clientName } : {}),
  });

  // Fast tier (2026-12-31): the rules stay authoritative; the model only fills
  // the facets Arabic free text left empty, and never invents a value. With no
  // provider configured this returns the rules' answer unchanged.
  let mergedPrefs: LeilaLeadPreferences = rulePrefs;
  try {
    const filled = await extractIntakeFastTier(event.message, {
      dealType: rulePrefs.dealType,
      budgetMax: rulePrefs.budgetMax,
      bedrooms: rulePrefs.bedrooms,
      compound: rulePrefs.compound,
    });
    if (filled.source === 'llm') {
      mergedPrefs = {
        ...rulePrefs,
        ...(filled.dealType ? { dealType: filled.dealType } : {}),
        ...(filled.budgetMax ? { budgetMax: filled.budgetMax } : {}),
        ...(filled.bedrooms ? { bedrooms: filled.bedrooms } : {}),
        ...(filled.compound ? { compound: filled.compound } : {}),
      };
    }
  } catch {
    // The fast tier must never cost a client a reply.
  }

  const nextTurns: LeilaConversationTurn[] = [
    ...prevMem.turns.slice(-18),
    { role: 'client', text: event.message, at: nowIso },
  ];

  // Skill 4: Edge-case Telegram handoff
  const edge = detectEdgeCaseHandoff(event.message);
  if (edge.isEdgeCase) {
    await deps.notifyAhmedTelegram({
      kind: 'edge_case_handoff',
      clientPhone,
      unitCode: prevMem.lastCitedUnitCodes[0],
      summary: `Reason=${edge.reason} | Message="${event.message.slice(0, 280)}"`,
    });
    const replyText =
      `أهلاً بحضرتك، فاهمة طلبك كويس جداً. حوّلت رسالتك فوراً لأ/ ${LEILA_ADVISOR_NAME} وهيتواصل مع حضرتك بنفسه من رقمنا الرسمي ${LEILA_PUBLIC_PHONE} في أقرب وقت علشان يتابع معاك كل التفاصيل.`;
    const updatedMemory: LeilaClientMemory = {
      phone: clientPhone,
      channelLine: 'line-2',
      activeAgent: 'leila',
      preferences: mergedPrefs,
      turns: [...nextTurns, { role: 'leila', text: replyText, at: nowIso }],
      lastCitedUnitCodes: prevMem.lastCitedUnitCodes,
      stage: 'handoff',
      handoffReason: edge.reason,
      updatedAt: nowIso,
    };
    await deps.saveMemory(updatedMemory);
    return {
      handled: true,
      activeAgent: 'leila',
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

  // Skill 3: Viewing / callback booking routed to Ahmed Fawzy
  if (detectViewingOrCallbackIntent(event.message)) {
    const explicitCodeMatch = event.message.match(/\b(SE-[A-Z0-9-]{4,}|[A-Z]{2,5}-[A-Z0-9]{2,}-[A-Z0-9.-]{2,})\b/i);
    const unitCode = explicitCodeMatch ? explicitCodeMatch[1].toUpperCase() : prevMem.lastCitedUnitCodes[0];
    await deps.saveBooking({
      clientPhone,
      clientName: mergedPrefs.clientName,
      unitCode,
      requestedTimeText: event.message.slice(0, 200),
      assignedAdvisor: LEILA_ADVISOR_NAME,
      publicPhone: LEILA_PUBLIC_PHONE,
      createdAt: nowIso,
    });
    await deps.notifyAhmedTelegram({
      kind: 'viewing_booking',
      clientPhone,
      unitCode,
      summary: `Client requested viewing/callback: "${event.message.slice(0, 240)}"`,
    });
    const unitLabel = unitCode ? ` للوحدة (${unitCode})` : '';
    const replyText =
      `عيني لحضرتك! سجّلت طلب المعاينة/المكالمة${unitLabel} وحوّلته فوراً لأ/ ${LEILA_ADVISOR_NAME}. هيتواصل مع حضرتك للتأكيد النهائي من رقمنا الرسمي ${LEILA_PUBLIC_PHONE}.`;
    const updatedMemory: LeilaClientMemory = {
      phone: clientPhone,
      channelLine: 'line-2',
      activeAgent: 'leila',
      preferences: mergedPrefs,
      turns: [...nextTurns, { role: 'leila', text: replyText, at: nowIso }],
      lastCitedUnitCodes: unitCode
        ? [unitCode, ...prevMem.lastCitedUnitCodes.filter((c) => c !== unitCode)].slice(0, 5)
        : prevMem.lastCitedUnitCodes,
      stage: 'booking',
      updatedAt: nowIso,
    };
    await deps.saveMemory(updatedMemory);
    return {
      handled: true,
      activeAgent: 'leila',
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

  // Objection playbook
  const objectionKey = detectObjection(event.message);
  if (objectionKey) {
    const replyText = LEILA_OBJECTION_PLAYBOOK[objectionKey];
    const updatedMemory: LeilaClientMemory = {
      phone: clientPhone,
      channelLine: 'line-2',
      activeAgent: 'leila',
      preferences: mergedPrefs,
      turns: [...nextTurns, { role: 'leila', text: replyText, at: nowIso }],
      lastCitedUnitCodes: prevMem.lastCitedUnitCodes,
      stage: prevMem.stage === 'greeting' ? 'qualifying' : prevMem.stage,
      updatedAt: nowIso,
    };
    await deps.saveMemory(updatedMemory);
    return {
      handled: true,
      activeAgent: 'leila',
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

  // Skill 1 & 2: Live Supabase search (verified R2 photos first, Owner_Phone redacted) + Client_Requests
  const hasSearchCriteria = Boolean(
    mergedPrefs.compound || mergedPrefs.dealType || mergedPrefs.budgetMax || mergedPrefs.bedrooms,
  );
  let savedClientRequest = false;
  let matchedUnits: LeilaInventoryUnit[] = [];
  const rawOwnerPhones: string[] = [];
  const rawOwnerNames: string[] = [];

  if (hasSearchCriteria) {
    const rawUnits = await deps.searchInventory(mergedPrefs);
    for (const r of rawUnits) {
      if (r.owner_phone) rawOwnerPhones.push(String(r.owner_phone));
      if (r.Owner_Phone) rawOwnerPhones.push(String(r.Owner_Phone));
      // The owner's name travels in the same row and must not reach a client
      // either (2026-12-31): the firewall strips phones AND names AND notes.
      for (const key of ['owner_name', 'Owner_Name', 'contact_name', 'Contact_Name']) {
        if (r[key]) rawOwnerNames.push(String(r[key]));
      }
    }
    matchedUnits = rawUnits
      // 'active' is the status the public catalogue uses; 'available' is accepted
      // because older rows and the sheet still use it.
      .filter((r) => ['active', 'available'].includes(String(r.status || 'active').toLowerCase()))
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
      const specs = [u.propertyType, u.areaSqm ? `${u.areaSqm}م` : '', u.bedrooms ? `${u.bedrooms} غرف` : '']
        .filter(Boolean)
        .join(' • ');
      // Every outbound unit carries three things (2026-12-31): its public code, the
      // page a client can open, and one real photo when the unit has one. The link
      // reads the one site address in SiteConfig rather than a copy of the literal.
      // Only a real public code gets a page link: a row whose code fell back to
      // its uuid has no /u/ page, and a link that 404s is worse than none.
      const hasPublicCode = Boolean(u.code) && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(u.code);
      const publicLink = hasPublicCode ? `${SiteConfig.siteUrl}/u/${encodeURIComponent(u.code)}` : '';
      const photo = u.r2Photos[0];
      return [
        `${idx + 1}) كود ${u.code} — ${u.compound} (${specs}) — ${priceText} [${photoBadge}]`,
        ...(publicLink ? [publicLink] : []),
        ...(photo ? [photo] : []),
      ].join('\n');
    });
    replyText = [
      'أهلاً بحضرتك! دي أنسب الوحدات المتاحة حالياً (بدأنا بالوحدات الموثقة بالصور):',
      ...lines,
      `لو في وحدة عجبت حضرتك ابعتلي كودها نرتب المعاينة فوراً مع أ/ ${LEILA_ADVISOR_NAME} (${LEILA_PUBLIC_PHONE_DISPLAY} / ${LEILA_PUBLIC_PHONE}).`,
    ].join('\n');
  } else if (hasSearchCriteria) {
    skillUsed = 'lead_qualification';
    stage = 'qualifying';
    const savedNote = savedClientRequest ? ' وسجّلت طلبك عندنا في قائمة الطلبات' : '';
    replyText =
      `أهلاً بحضرتك! استلمت تفاصيل طلبك${savedNote}. ممكن بس تأكدلي ${!mergedPrefs.budgetMax ? 'الميزانية التقريبية' : 'عدد الغرف المطلوب'} وهنجهزلك أفضل اختيارات متاحة ونتواصل معاك من رقمنا الرسمي ${LEILA_PUBLIC_PHONE}.`;
  } else {
    skillUsed = 'lead_qualification';
    // Fast tier: when the rules recognise nothing, ask the model whether this is
    // a greeting, a question or something else. It decides the stage (which drives
    // follow-up), never the words: the reply stays the one intake card.
    let intent: Awaited<ReturnType<typeof classifyClientIntent>> | null = null;
    try {
      intent = await classifyClientIntent(event.message);
    } catch {
      intent = null;
    }
    stage = intent && (intent.intent === 'faq' || intent.intent === 'unknown') ? 'qualifying' : 'greeting';
    // The structured intake prompt is main's contract (tests: unit-code-2027, openclaw-coo-4roles).
    // With nothing qualified yet it returns the full Arabic intake list; with partial details it
    // asks only for what is missing. One prompt, one place.
    replyText = LEILA_CLIENT_INTAKE_PROMPT_AR;
  }

  replyText = redactOwnerPhonesFromText(replyText, rawOwnerPhones);
  // The same guard for names and internal notes, at the one point every reply passes.
  replyText = sanitizeOutboundText(replyText, {
    ownerPhones: rawOwnerPhones,
    ownerNames: rawOwnerNames,
  });

  const updatedMemory: LeilaClientMemory = {
    phone: clientPhone,
    channelLine: 'line-2',
    activeAgent: 'leila',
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
    activeAgent: 'leila',
    failoverTriggered: false,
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

/**
 * Primary/Fallback Line-2 Orchestrator: Leila <-> OpenClaw sharing `public.client_memory`.
 * If the primary agent throws or returns failure, automatically fails over to the secondary
 * agent using the SAME persisted client memory record.
 */
export async function handleLine2ConciergeWithFailover(
  event: LeilaInboundEvent,
  deps: LeilaDependencies = createSupabaseLeilaDependencies(),
  { primary = 'leila' }: { primary?: 'leila' | 'openclaw' } = {},
): Promise<LeilaReplyResult> {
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
      corpusLoaded: loadLeilaCorpusProfile().loadedFromDisk,
    };
  }

  const clientPhone = normalizeEgyptClientPhone(event.clientPhone) || event.clientPhone;
  const runOpenClaw = async (failoverTriggered: boolean): Promise<LeilaReplyResult> => {
    if (!deps.callOpenClaw) {
      throw new Error('openclaw_handler_unavailable');
    }
    const nowIso = new Date().toISOString();
    const prevMem = (await deps.loadMemory(clientPhone)) || {
      phone: clientPhone,
      channelLine: 'line-2' as const,
      activeAgent: 'openclaw' as const,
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
    let rawUnits: Array<Record<string, unknown>> = [];
    if (mergedPrefs.compound || mergedPrefs.dealType || mergedPrefs.budgetMax) {
      try {
        rawUnits = await deps.searchInventory(mergedPrefs);
      } catch {
        rawUnits = [];
      }
    }
    const ownerPhones = rawUnits
      .flatMap((r) => [String(r.owner_phone || ''), String(r.Owner_Phone || '')])
      .filter(Boolean);
    const matchedUnits = rawUnits
      .filter((r) => String(r.status || 'available').toLowerCase() === 'available')
      .map(sanitizePublicUnit)
      .slice(0, 3);

    const workingMem: LeilaClientMemory = { ...prevMem, preferences: mergedPrefs, activeAgent: 'openclaw' };
    const res = await deps.callOpenClaw({ event, memory: workingMem, matchedUnits });
    if (!res.ok || !res.replyText) {
      throw new Error(res.error || 'openclaw_failed');
    }
    // This path only holds the sanitised units and the owner phones it collected,
    // so the phone guard is what it can apply; the name and note guard runs on the
    // primary path where the raw row is in scope.
    const safeReply = sanitizeOutboundText(redactOwnerPhonesFromText(res.replyText, ownerPhones), {
      ownerPhones,
    });
    const nextMem: LeilaClientMemory = {
      ...workingMem,
      turns: [
        ...prevMem.turns.slice(-18),
        { role: 'client', text: event.message, at: nowIso },
        { role: 'openclaw', text: safeReply, at: nowIso },
      ],
      lastCitedUnitCodes: matchedUnits.length > 0 ? matchedUnits.map((u) => u.code) : prevMem.lastCitedUnitCodes,
      stage: matchedUnits.length > 0 ? 'matching' : prevMem.stage,
      updatedAt: nowIso,
    };
    await deps.saveMemory(nextMem);
    return {
      handled: true,
      activeAgent: 'openclaw',
      failoverTriggered,
      skillUsed: 'openclaw_concierge',
      replyText: safeReply,
      matchedUnits,
      savedClientRequest: false,
      bookedViewing: false,
      handedOffToAhmed: false,
      memory: nextMem,
      corpusLoaded: loadLeilaCorpusProfile().loadedFromDisk,
    };
  };

  if (primary === 'leila') {
    try {
      return await handleLeilaLine2Message(event, deps);
    } catch {
      return await runOpenClaw(true);
    }
  }

  try {
    return await runOpenClaw(false);
  } catch {
    const fallback = await handleLeilaLine2Message(event, deps);
    return { ...fallback, activeAgent: 'leila', failoverTriggered: true };
  }
}

export { LEILA_PROMPT };
