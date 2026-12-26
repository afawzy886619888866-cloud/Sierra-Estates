import crypto from 'node:crypto';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { logger } from '@/lib/logger';
import { scheduleViewing } from './viewing-engine';
import { loadSnapshotUnits } from '@/lib/inventory/snapshot-lazy';
import { mentionsCairoPlaza, withCairoPlazaNotice } from '@/lib/server/cairo-plaza-notice';
import { buildOwnerInquiryMessage } from './ClientMatchVerification';
import {
  SESSIONS_STORE_KEY,
  getSessions as storeGetSessions,
  saveSessions as storeSaveSessions,
  sweepTimeouts as storeSweepTimeouts,
  type VerificationUnitItem,
  type BatchAvailabilitySession,
} from './AvailabilitySessionStore';

// Session interfaces + the light session store live in AvailabilitySessionStore
// (automation enhancement 2026-11-20: the cron sweep must NOT pull this
// module's heavy deps — 6.7 MB snapshot.json / Gemini / WhatsApp — under
// Cloudflare's FREE-plan 10 ms CPU cap). Types re-exported unchanged.
export type { VerificationUnitItem, BatchAvailabilitySession } from './AvailabilitySessionStore';
export { SESSIONS_STORE_KEY };

const API_KEY = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY || '';
const genAI = API_KEY ? new GoogleGenerativeAI(API_KEY) : null;

export class AvailabilityVerificationService {
  public static readonly MAX_UNITS_LIMIT = 40;
  public static readonly SLA_TIMEOUT_MS = 60 * 60 * 1000; // 1 Hour (3600s)

  /**
   * MANDATORY Cairo Plaza notice (announcement/DISCLAIMER-POLICY.md): every
   * CLIENT-facing auto-sent message that involves (or mentions) Cairo Plaza
   * El-Mataria must carry the official Booking & Contracting steps verbatim at
   * the bottom. Broker/owner inquiries are B2B operational, not client-facing
   * content, and stay unwrapped by design.
   */
  private static maybeApplyNotice(text: string, context: string): string {
    return mentionsCairoPlaza(text) || mentionsCairoPlaza(context)
      ? withCairoPlazaNotice(text)
      : text;
  }

  /**
   * Look up unit details from the committed snapshot. The snapshot is
   * loaded LAZILY (loadSnapshotUnits) — never statically at module init,
   * which blew the cold-isolate startup budget (error 1101 on the
   * check-availability-sla cron). Call `ensureUnitIndex()` before relying
   * on this method.
   */
  private static unitIndex: any[] | null = null;

  public static async ensureUnitIndex(): Promise<any[]> {
    if (!this.unitIndex) this.unitIndex = await loadSnapshotUnits();
    return this.unitIndex;
  }

  public static findUnitById(unitId: string): any | null {
    const rawUnits: any[] = this.unitIndex || [];
    const found = rawUnits.find(
      (u) => u.id === unitId || u.code === unitId || String(u.id) === String(unitId)
    );
    return found || null;
  }

  /**
   * Helper to fetch all sessions — delegates to the light AvailabilitySessionStore.
   */
  public static async getSessions(): Promise<Record<string, BatchAvailabilitySession>> {
    return storeGetSessions();
  }

  /**
   * Helper to persist sessions — delegates to the light AvailabilitySessionStore.
   */
  public static async saveSessions(sessions: Record<string, BatchAvailabilitySession>): Promise<void> {
    return storeSaveSessions(sessions);
  }

  /**
   * Dispatches an outbound WhatsApp message using Meta API or fallback simulation
   */
  public static async sendWhatsApp(toPhone: string, message: string): Promise<boolean> {
    const token = process.env.WHATSAPP_API_TOKEN || process.env.WHATSAPP_META_TOKEN;
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || process.env.WHATSAPP_PHONE_ID;

    const cleanPhone = toPhone.replace(/[^0-9+]/g, '').replace(/^00/, '+');

    if (!token || !phoneId) {
      // NOT A SUCCESS (2026-12-26). This returned true, so every caller
      // (lines 225, 258, 407, 421, 477) recorded an outreach that never left
      // the building as delivered. Production has no WhatsApp config
      // (/api/health/deep: whatsappGateway host null), so every availability
      // verification this class performed reported a contact that did not
      // happen. It fails now, with the reason in the log.
      logger.error(
        `[WhatsApp Dispatch] not configured (WHATSAPP_API_TOKEN / WHATSAPP_PHONE_NUMBER_ID missing) — no message sent to ${cleanPhone}`,
      );
      return false;
    }

    try {
      const apiPhone = cleanPhone.replace(/^\+/, '');
      const res = await fetch(`https://graph.facebook.com/v20.0/${phoneId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: apiPhone,
          type: 'text',
          text: { body: message },
        }),
      });

      if (!res.ok) {
        logger.error(`[WhatsApp Dispatch] Error sending to ${cleanPhone}: ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      logger.error(`[WhatsApp Dispatch] Exception sending to ${cleanPhone}: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Creates a new Batch Availability Verification Session.
   * Maximum allowed units: 40.
   */
  public static async createBatchRequest(params: {
    clientName: string;
    clientPhone: string;
    unitIds: string[];
    notes?: string;
  }): Promise<BatchAvailabilitySession> {
    const { clientName, clientPhone, unitIds, notes } = params;

    if (!unitIds || unitIds.length === 0) {
      throw new Error('Selection Net is empty. Please select at least 1 unit.');
    }

    // Load the (lazily imported) catalog index before unit lookups below.
    await this.ensureUnitIndex();

    if (unitIds.length > this.MAX_UNITS_LIMIT) {
      throw new Error(
        `Maximum selection limit exceeded: ${unitIds.length} units selected. Maximum allowed is ${this.MAX_UNITS_LIMIT} units.`
      );
    }

    const now = Date.now();
    const expiresAt = now + this.SLA_TIMEOUT_MS;
    const sessionId = `req-net-${now}-${crypto.randomBytes(4).toString('hex')}`;

    const verificationUnits: VerificationUnitItem[] = [];

    for (const id of unitIds) {
      const unit = await this.findUnitById(id);
      const unitCode = unit?.code || id;
      // §21 no-fabrication: unknown compound/type stay empty — the inquiry
      // message phrases around them instead of inventing 'New Cairo'/'Apartment'.
      const compound = unit?.compound || '';
      const propertyType = unit?.type || '';
      const operation = (unit?.mode || 'sale').toLowerCase();
      const priceLabel = unit?.priceLabel || (unit?.price ? `${Number(unit.price).toLocaleString()} EGP` : 'Price on request');
      const price = Number(unit?.price) || 0;

      // Extract contact details
      let contactPhone = '';
      let contactName = 'Property Representative';
      let ownerType: 'owner' | 'broker' | 'unknown' = 'unknown';

      if (unit?.whatsapp) {
        contactPhone = unit.whatsapp.replace('https://wa.me/', '+');
      }

      if (!contactPhone && unit?.description) {
        const phoneMatch = unit.description.match(/contact:\s*([0-9+.]+)/i);
        if (phoneMatch) contactPhone = phoneMatch[1].replace('.0', '');
        const nameMatch = unit.description.match(/name:\s*([^|]+)/i);
        if (nameMatch) contactName = nameMatch[1].trim();
      }

      if (unit?.segment?.includes('owner') || unit?.party?.toLowerCase() === 'owner') {
        ownerType = 'owner';
      } else if (unit?.segment?.includes('broker') || unit?.party?.toLowerCase() === 'broker') {
        ownerType = 'broker';
      }

      // §21: no fabricated placeholder phone numbers. Without a real contact
      // on file the inquiry is NOT dispatched — the unit is marked
      // no_contact_on_file for manual follow-up instead of texting a dummy.
      const hasContact = Boolean(contactPhone);

      const item: VerificationUnitItem = {
        unitId: id,
        unitCode,
        compound,
        propertyType,
        operation,
        priceLabel,
        price,
        contactPhone,
        contactName,
        ownerType,
        status: hasContact ? 'inquiry_sent' : 'no_contact_on_file',
        sentAt: now,
        expiresAt,
        refinedNotes: hasContact
          ? undefined
          : 'لا يوجد رقم تواصل موثق للوحدة — يتطلب متابعة يدوية',
        photoUrls: unit?.img ? [unit.img] : [],
      };

      verificationUnits.push(item);

      // Dispatch WhatsApp to unit owner/broker — only when a real contact exists
      if (hasContact) {
        // Template lives in ClientMatchVerification.buildOwnerInquiryMessage
        // (shared byte-for-byte with the client-matches verification flow).
        const inquiryMsg = buildOwnerInquiryMessage({
          contactName,
          unitCode,
          compound,
          propertyType,
          operation,
          priceLabel,
        });

        await this.sendWhatsApp(contactPhone, inquiryMsg);
      } else {
        logger.warn(
          `[AvailabilityService] Unit ${unitCode}: no contact on file — marked no_contact_on_file, inquiry not dispatched`
        );
      }
    }

    const session: BatchAvailabilitySession = {
      id: sessionId,
      clientName,
      clientPhone,
      notes,
      createdAt: now,
      expiresAt,
      status: 'active',
      units: verificationUnits,
      viewingProposed: false,
      viewingScheduled: false,
    };

    const sessions = await this.getSessions();
    sessions[sessionId] = session;
    await this.saveSessions(sessions);

    // Send confirmation to client
    const clientConfirmation =
      `أهلاً أستاذ ${clientName}،\n` +
      `تم استلام طلب التحقق لعدد (${verificationUnits.length}) وحدة تم اختيارها عبر رادار سييرا العقارية بنجاح! 🎯\n\n` +
      `جاري التواصل مع الملاك والوسطاء الذين لديهم أرقام تواصل موثقة لطلب أحدث الصور وتأكيد التوافر.\n` +
      `⏱️ نطبق معيار استجابة سريع (ساعة واحدة كحد أقصى)، وسيتم استبعاد أي وحدة لا يتم الرد عليها للحفاظ على وقتكم الثمين.\n\n` +
      `سنوافيكم هنا بالصور والتفاصيل المؤكدة تباعاً! 📸`;

    await this.sendWhatsApp(
      clientPhone,
      this.maybeApplyNotice(
        clientConfirmation,
        verificationUnits.map((u) => `${u.compound} ${u.unitCode}`).join(' ') + ' ' + (notes || '')
      )
    );

    return session;
  }

  /**
   * Sweeps active sessions and enforces the 1-Hour SLA — delegates to the
   * light AvailabilitySessionStore (cron path must stay CPU-light).
   */
  public static async sweepTimeouts(): Promise<{ expiredUnitsCount: number; updatedSessions: number }> {
    return storeSweepTimeouts();
  }

  /**
   * Handles inbound replies from owners/brokers.
   * Uses Gemini AI to analyze availability, refine description & photos,
   * then automatically forwards verified details to the client and proposes a viewing date.
   */
  public static async handleOwnerReply(params: {
    fromPhone: string;
    replyText: string;
    mediaUrls?: string[];
  }): Promise<{ matchedUnitCode?: string; clientNotified: boolean; responseSummary: string } | null> {
    const { fromPhone, replyText, mediaUrls = [] } = params;
    const cleanFrom = fromPhone.replace(/[^0-9]/g, '');

    const sessions = await this.getSessions();
    let matchedSession: BatchAvailabilitySession | null = null;
    let matchedUnit: VerificationUnitItem | null = null;

    // Locate active unit inquiry matching sender phone (strict 9-digit suffix match & client exclusion)
    if (cleanFrom.length >= 9) {
      const fromSuffix9 = cleanFrom.slice(-9);
      for (const sessionId of Object.keys(sessions)) {
        const s = sessions[sessionId];
        const cleanClient = (s.clientPhone || '').replace(/[^0-9]/g, '');
        // Guard: Sender cannot be the client themselves
        if (cleanClient.length >= 9 && cleanClient.slice(-9) === fromSuffix9) {
          continue;
        }

        for (const u of s.units) {
          const cleanContact = (u.contactPhone || '').replace(/[^0-9]/g, '');
          if (
            cleanContact.length >= 9 &&
            cleanContact.slice(-9) === fromSuffix9 &&
            u.status === 'inquiry_sent'
          ) {
            matchedSession = s;
            matchedUnit = u;
            break;
          }
        }
        if (matchedUnit) break;
      }
    }

    if (!matchedSession || !matchedUnit) {
      logger.info(`[AvailabilityService] Inbound message from ${fromPhone} did not match any pending inquiry.`);
      return null;
    }

    // AI Refinement of owner response
    let isAvailable = true;
    let refinedSummary = replyText;

    if (genAI) {
      try {
        const model = genAI.getGenerativeModel({ model: process.env.GEMINI_MODEL || 'gemini-3.5-flash' });
        const prompt = `
Analyze this real estate owner/broker reply regarding unit "${matchedUnit.unitCode}" in "${matchedUnit.compound}":
Reply text: "${replyText}"

Determine:
1. Is the unit currently available? (YES / NO)
2. Extract refined key details (Price negotiation, delivery condition, availability date, view notes).
3. Return clean JSON in this format:
{"available": true, "refinedNotes": "short arabic summary of availability and key conditions"}`;

        const res = await model.generateContent(prompt);
        const text = res.response.text();
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          isAvailable = Boolean(parsed.available);
          refinedSummary = parsed.refinedNotes || replyText;
        }
      } catch (err) {
        logger.warn(`[AvailabilityService] Gemini extraction fallback used: ${(err as Error).message}`);
      }
    } else {
      // Heuristic fallback
      const lower = replyText.toLowerCase();
      if (
        lower.includes('غير متاح') ||
        lower.includes('اتأجرت') ||
        lower.includes('اتباعت') ||
        lower.includes('sold') ||
        lower.includes('rented') ||
        lower.includes('not available')
      ) {
        isAvailable = false;
      }
    }

    matchedUnit.replyReceivedAt = Date.now();
    matchedUnit.rawReplyText = replyText;
    matchedUnit.status = isAvailable ? 'available' : 'unavailable';
    matchedUnit.refinedNotes = refinedSummary;

    if (mediaUrls.length > 0) {
      matchedUnit.photoUrls = Array.from(new Set([...matchedUnit.photoUrls, ...mediaUrls]));
    }

    await this.saveSessions(sessions);

    // Synchronize confirmed availability directly to authoritative Supabase public.listings
    try {
      const { ListingAvailabilitySyncService } = await import('./ListingAvailabilitySyncService');
      await ListingAvailabilitySyncService.syncFromInboundOwnerMessage({
        unitId: matchedUnit.unitId || matchedUnit.unitCode,
        ownerPhone: fromPhone,
        text: replyText,
        mediaUrls,
      });
    } catch (syncErr: any) {
      logger.warn(`[AvailabilityService] Error syncing listing to Supabase: ${syncErr?.message}`);
    }

    // If unit is confirmed available, forward sanitized advisory details to the client (ZERO RAW OWNER NOTES / ZERO PHONES)
    if (isAvailable) {
      const clientUpdate =
        `أهلاً أستاذ ${matchedSession.clientName}،\n` +
        `بشرى سارة! 🌟 تم تأكيد توافر الوحدة التي طلبتها وجاهزيتها للمعاينة:\n\n` +
        `🏢 *الوحدة:* كود ${matchedUnit.unitCode} (${matchedUnit.propertyType})\n` +
        `📍 *الكمبوند:* ${matchedUnit.compound}\n` +
        `💰 *السعر:* ${matchedUnit.priceLabel}\n` +
        `✅ *حالة الوحدة:* جاهزة للمعاينة الفورية ومطابقة للمواصفات\n` +
        (matchedUnit.photoUrls.length > 0
          ? `📸 *الصور:* تم إرفاق صور الوحدة الحديثة بنجاح.\n\n`
          : `\n`) +
        `ما رأي حضرتك في الوحدة وتفاصيلها؟ وهل ترغب في تحديد موعد لمعاينتها على الطبيعة؟ 🗓️`;

      await this.sendWhatsApp(
        matchedSession.clientPhone,
        this.maybeApplyNotice(clientUpdate, `${matchedUnit.compound}`)
      );
      matchedSession.viewingProposed = true;
      await this.saveSessions(sessions);
      return { matchedUnitCode: matchedUnit.unitCode, clientNotified: true, responseSummary: refinedSummary };
    } else {
      const clientUnavailableUpdate =
        `أهلاً أستاذ ${matchedSession.clientName}،\n` +
        `إفادة سريعة بخصوص الوحدة كود ${matchedUnit.unitCode} في ${matchedUnit.compound}:\n` +
        `تم التحقق من الوحدة وتبين أنها غير متاحة حالياً (تم حجزها أو تأجيرها مؤخراً).\n` +
        `نواصل فحص باقي الوحدات المختارة في رادارك وسنوافيكم بالمتاح فوراً! 🔍`;

      await this.sendWhatsApp(
        matchedSession.clientPhone,
        this.maybeApplyNotice(clientUnavailableUpdate, `${matchedUnit.compound}`)
      );
      return { matchedUnitCode: matchedUnit.unitCode, clientNotified: true, responseSummary: 'Unit unavailable' };
    }
  }

  public static async handleClientViewingConfirmation(params: {
    clientPhone: string;
    clientMessage?: string;
  }): Promise<{ scheduled: boolean; viewingId?: string; message: string }> {
    const { clientPhone } = params;


    const cleanClient = clientPhone.replace(/[^0-9]/g, '');

    const sessions = await this.getSessions();
    let matchedSession: BatchAvailabilitySession | null = null;

    for (const sessionId of Object.keys(sessions)) {
      const s = sessions[sessionId];
      if (s.clientPhone.replace(/[^0-9]/g, '').includes(cleanClient)) {
        matchedSession = s;
        break;
      }
    }

    if (!matchedSession) {
      return { scheduled: false, message: 'No active inquiry session found for client.' };
    }

    // Identify first available unit in the session
    const availableUnit = matchedSession.units.find((u) => u.status === 'available');
    const unitId = availableUnit ? availableUnit.unitId : 'general-tour';

    // Parse date or set to tomorrow at 4 PM
    const scheduledDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
    scheduledDate.setHours(16, 0, 0, 0);

    const viewingId = await scheduleViewing(
      matchedSession.clientPhone,
      unitId,
      'advisor-hermes',
      scheduledDate
    );

    matchedSession.viewingScheduled = true;
    matchedSession.scheduledViewingId = viewingId;
    await this.saveSessions(sessions);

    const confirmationMsg =
      `تم تسجيل موعد المعاينة المبدئي بنجاح! 🗓️✨\n\n` +
      `الموعد: ${scheduledDate.toLocaleDateString('ar-EG', { weekday: 'long', month: 'long', day: 'numeric' })} في تمام الساعة 4:00 عصراً.\n` +
      `سيتواصل معكم مستشار المعاينات الميدانية الخاص بكم لتأكيد نقطة الالتقاء وتنسيق تصريح الدخول. يسعدنا دائماً خدمتكم في سييرا العقارية!`;

    await this.sendWhatsApp(
      matchedSession.clientPhone,
      this.maybeApplyNotice(
        confirmationMsg,
        matchedSession.units.map((u) => `${u.compound} ${u.unitCode}`).join(' ')
      )
    );

    return { scheduled: true, viewingId, message: confirmationMsg };
  }
}
