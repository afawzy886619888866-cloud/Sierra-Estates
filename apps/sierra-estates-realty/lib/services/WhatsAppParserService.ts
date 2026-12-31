import { GoogleGenerativeAI } from "@google/generative-ai";
import { getSupabaseAdmin, insertRecord, updateRecord } from "@sierra-estates/db";
import { COLLECTIONS, type InboundAssetSignal } from "../models/schema";
import { buildSierraCodeMetadata, type PropertyCodeInput } from "./coding-algorithm";
import { StorageService } from "./StorageService";
import { logger } from '@/lib/logger';
import { enqueueWhatsAppJob } from '@/lib/server/whatsapp-queue';
import { GoogleSheetBridge } from './GoogleSheetBridge';

/**
 * sierra estates WHATSAPP INTELLIGENCE SERVICE
 * Core orchestrator for Stage 1 & 2 (Acquisition/Parsing).
 */

const API_KEY = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY || "";
const genAI = new GoogleGenerativeAI(API_KEY);

export class WhatsAppParserService {
  static formatWhatsAppMessage(data: { compound: string; price: number; bedrooms: number; [key: string]: any }): string {
    const brandingTag = process.env.BRANDING_TAG || 'Sierra Estates | Excellence in Living.';
    return [
      '*BEYOND BROKERAGE.*',
      `*${brandingTag}*`,
      '',
      `*${data.compound}*`,
      `Price: ${data.price} EGP`,
      `Bedrooms: ${data.bedrooms}`,
    ].join('\n');
  }

  /**
   * Raw parser that returns extracted JSON without persistence.
   */
  static async parseMessage(content: string, media?: { data: string, mimeType: string }) {
    if (!API_KEY) {
      logger.error("❌ [WhatsAppParserService] No API key found for Gemini. Please set GOOGLE_AI_API_KEY.");
      throw new Error("Gemini API key is missing. Neural parsing disabled.");
    }

    const modelName = process.env.GEMINI_MODEL || "gemini-3.5-flash";
    const model = genAI.getGenerativeModel({ model: modelName });

    const systemInstruction = `ROLE: You are the Sierra Estates Strategic Intelligence Parser (The Scribe).
    Your mission is to transform raw real estate text (Arabic/English/Fringlish) into cinematic data.

    OPERATIONAL PROTOCOL:
    1. VALIDATE: If the message is NOT a property listing, set "isListing" to false.
    2. FINANCIALS: Extract Price, Downpayment, Number of Installments, and Delivery Year.
    3. VALUATION: Estimate a "valuationScore" (0-100). High score (80+) for distress deals, under-market prices, or "لقطة" (bargain) mentions.
    4. LUXURY ASSETS: Identify "garden", "pool", "roof", "villa", "lake view", "prime", "corner".
    5. CODING: Strictly enforce the SBR Coding System (e.g., Villette, 3BD, Semi, 45k, Garden -> VS-3S-45K+G).

    JSON SCHEMA:
    {
      "isListing": boolean,
      "compound": string,
      "price": number,
      "bedrooms": number,
      "area": number,
      "type": "apartment" | "villa" | "land" | "office" | "townhouse" | "duplex" | "penthouse" | "studio" | "chalet",
      "finishing": "core_and_shell" | "semi_finished" | "fully_finished",
      "paymentPlan": {
        "downpayment": number,
        "installments": number,
        "deliveryDate": string
      },
      "sierraCode": string,
      "needsReview": boolean,
      "urgencyScore": number (0-100),
      "valuationScore": number (0-100),
      "sentiment": "positive" | "neutral" | "aggressive" | "desperate",
      "matchingKeywords": ["garden", "pool", "roof", "villa", "lake", "prime", "corner"],
      "phoneNumber": string
    }

    Respond ONLY with the JSON object.`;

    let result;
    if (media) {
      result = await model.generateContent([
        systemInstruction,
        { inlineData: media },
        content
      ]);
    } else {
      result = await model.generateContent([systemInstruction, content]);
    }

    const response = await result.response;
    const text = response.text();
    const jsonStr = text.replace(/```json|```/g, "").trim();
    return JSON.parse(jsonStr);
  }

  /**
   * Processes a raw message (text or image) and persists it.
   */
  static async processIncomingMessage(content: string, sender: string, groupName: string, media?: { data: string, mimeType: string }) {
    logger.info(`📡 Ingesting strategic intel from ${groupName}... (Multimodal: ${!!media})`);
    
    try {
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('AI parser timeout')), 4000)
      );

      let extractedData: any;
      try {
        extractedData = await Promise.race([this.parseMessage(content, media), timeoutPromise]);
      } catch {
        // Deterministic Arabic/English NLP fallback — §21 no-fabrication:
        // extract ONLY what the message actually carries. Unfound fields stay
        // undefined so downstream slot-filling ASKS the sender instead of
        // inventing an 18.5M EGP / 3-bed / 260 sqm Hyde Park listing.
        const isVilla = /villa|فيلا/i.test(content);
        const isTownhouse = /townhouse|تاون|توين/i.test(content);
        const isPenthouse = /penthouse|بنتهاوس/i.test(content);
        const isApartment = /apartment|شقة/i.test(content);
        const type = isVilla ? 'villa'
          : isTownhouse ? 'townhouse'
          : isPenthouse ? 'penthouse'
          : isApartment ? 'apartment'
          : undefined;

        let compound: string | undefined;
        if (/hyde\s*park|هايد\s*بارك/i.test(content)) compound = 'Hyde Park';
        else if (/mivida|ميفيدا/i.test(content)) compound = 'Mivida';
        else if (/palm\s*hills|بالم\s*هيلز/i.test(content)) compound = 'Palm Hills';
        else if (/madinaty|مدينتي/i.test(content)) compound = 'Madinaty';

        const priceMatch = content.match(/(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d+)?)\s*(?:مليون|m|million|egp|جنيه)/i);
        let price: number | undefined;
        if (priceMatch) {
          const num = parseFloat(priceMatch[1].replace(/,/g, ''));
          price = num < 1000 ? num * 1000000 : num;
        }

        const safeContent = (content || '').slice(0, 1000);
        const bedsMatch = safeContent.match(/(\d{1,3})\s*(?:غرف|غرفة|نوم|beds?|bd)/i);
        const areaMatch = safeContent.match(/(\d{1,5})\s*(?:متر|م²|م٢|sqm|m2)/i);

        const looksLikeListing = Boolean(
          price !== undefined ||
          compound !== undefined ||
          type !== undefined ||
          /للبيع|للايجار|للإيجار|for sale|for rent/i.test(content)
        );

        extractedData = {
          isListing: looksLikeListing,
          compound,
          price,
          bedrooms: bedsMatch ? parseInt(bedsMatch[1], 10) : undefined,
          area: areaMatch ? parseInt(areaMatch[1], 10) : undefined,
          type,
          finishing: undefined,
          technicalId: `WA-${Date.now()}`,
        };
      }

      // --- SIERRA INTELLIGENCE LAYER: CODES & DQE ---
      const { code, technicalId } = this.generateInternalCodes(extractedData, 'whatsapp');
      extractedData.sierraCode = extractedData.sierraCode || code;
      extractedData.technicalId = extractedData.technicalId || technicalId;

      let duplicateId = null;
      try {
        duplicateId = await Promise.race([
          this.checkForDuplicates(extractedData),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
      } catch {}
      
      const signalId = `sig-${Date.now()}`;
      try {
        const signal: Omit<InboundAssetSignal, 'id'> = {
          rawMessage: content,
          status: duplicateId ? 'duplicate' : 'parsed',
          sourceGroup: groupName,
          sourcePlatform: 'whatsapp',
          senderInfo: sender,
          isVerified: false,
          extractedData: extractedData,
          coordinates: this.simulateGeocoding(extractedData.compound),
          duplicateOf: duplicateId || undefined,
          intelligence: {
              urgencyScore: extractedData.urgencyScore || 50,
              valuationScore: extractedData.valuationScore || 50,
              featureCodes: this.extractFeatureCodes(extractedData.matchingKeywords || []) as import('../models/schema').SierraFeatureCode[]
          },
          orchestrationState: {
            stage: 'S3',
            status: 'completed'
          }
        };

        const created = await Promise.race([
          insertRecord<{ id: string }>(COLLECTIONS.brokerListings, signal),
          new Promise<any>((_, reject) => setTimeout(() => reject(new Error('Database timeout')), 2000)),
        ]);

        const uploadedMediaUrls: string[] = [];
        if (media && created?.id) {
          try {
            const mediaUrl = await StorageService.uploadPropertyMedia(created.id, media.data, media.mimeType);
            uploadedMediaUrls.push(mediaUrl);
            // `intelligence` is one JSONB column, so the dotted-path update
            // becomes a merge of the object we just wrote.
            await updateRecord(COLLECTIONS.brokerListings, created.id, {
              mediaUrls: [mediaUrl],
              intelligence: { ...signal.intelligence, hasVisualReference: true },
            });
          } catch {}
        }

        // Autonomous Bridge: Push parsed unit to live Google Sheet (Master_Inventory gid 1734301610)
        if (extractedData.isListing && !duplicateId) {
          GoogleSheetBridge.pushUnitToSheet({
            code: extractedData.sierraCode,
            compound: extractedData.compound || '',
            propertyType: extractedData.type || 'apartment',
            mode: /rent|إيجار|ايجار/i.test(content) ? 'Rent' : 'Sale',
            price: extractedData.price || 0,
            bedrooms: extractedData.bedrooms,
            space: extractedData.area,
            mediaUrls: uploadedMediaUrls,
            phone: sender,
            groupName: groupName,
            notes: content.slice(0, 300),
          }).catch((err) => logger.warn('[WhatsAppParserService] Sheet bridge sync skipped:', err));
        }

        return { id: created.id, data: extractedData, isDuplicate: !!duplicateId };
      } catch {
        return { id: signalId, data: extractedData, isDuplicate: false };
      }
    } catch (error) {
      logger.error("❌ Neural Parsing Engine Fallback:", error);
      return { id: `sig-${Date.now()}`, data: { isListing: true }, isDuplicate: false };
    }
  }

  /**
   * Simulates geospatial mapping based on compound name for the 'Live Map' feature.
   */
  private static simulateGeocoding(compound: string | null): { lat: number; lng: number } | undefined {
    const coordsMap: Record<string, {lat: number, lng: number}> = {
      'Mivida': { lat: 30.015, lng: 31.490 },
      'Mountain View': { lat: 30.035, lng: 31.470 },
      'Hyde Park': { lat: 30.005, lng: 31.480 },
      'CFC': { lat: 30.010, lng: 31.510 },
      'Palm Hills': { lat: 30.025, lng: 31.460 }
    };
    
    if (compound && coordsMap[compound]) return coordsMap[compound];
    // §21: unknown compound → no coordinate (a random jittered pin would
    // place a real listing at a fabricated location on the Live Map).
    return undefined;
  }

  private static generateInternalCodes(data: any, source: string): { code: string, technicalId: string } {
    const input: PropertyCodeInput = {
      locationCode: data.compound || "UNK",
      rooms: data.bedrooms || 0,
      furnishingStatus: this.mapFinishingToStatus(data.finishing),
      price: data.price || 0,
      currency: 'EGP',
      features: data.matchingKeywords?.filter((k: string) => ['garden', 'pool', 'roof', 'villa'].includes(k.toLowerCase()))
    };
    
    const meta = buildSierraCodeMetadata(input, source, 'SB');
    return { code: meta.code, technicalId: meta.technicalId };
  }

  private static mapFinishingToStatus(finishing?: string): 'F' | 'U' | 'K' | 'S' {
    if (!finishing) return 'U';
    const f = finishing.toLowerCase();
    if (f.includes('fully') || f.includes('ultra')) return 'F';
    if (f.includes('semi')) return 'S';
    if (f.includes('core')) return 'U';
    return 'U';
  }

  /**
   * DQE (Data Quality Estimation): Scans for near-duplicates in the inventory.
   */
  private static async checkForDuplicates(data: any): Promise<string | null> {
    if (!data.compound || !data.price) return null;

    // `extracted_data` is a JSONB column, so these filter on keys inside it and
    // have to go through the client directly — the record layer snake_cases
    // whole column names, which would corrupt a JSON path. The keys read
    // snake_cased because that same layer converts payload keys recursively.
    const { data: rows, error } = await getSupabaseAdmin()
      .from(COLLECTIONS.brokerListings)
      .select('id, extracted_data')
      .eq('extracted_data->>compound', String(data.compound))
      .eq('extracted_data->>bedrooms', String(data.bedrooms));

    if (error) throw new Error(`[supabase:checkForDuplicates] ${error.message}`);

    const margin = 0.05; // 5% price margin

    for (const row of rows ?? []) {
      const existing = (row as { id: string; extracted_data?: InboundAssetSignal['extractedData'] });
      const existingPrice = existing.extracted_data?.price || 0;
      const priceDiff = Math.abs(existingPrice - data.price) / (existingPrice || 1);

      if (priceDiff <= margin) {
        return existing.id;
      }
    }

    return null;
  }

  /**
   * Maps matching keywords to the strategic feature codes used by ROI analysis.
   */
  private static extractFeatureCodes(keywords: string[]): string[] {
    const map: Record<string, string> = {
        'garden': 'G',
        'pool': 'P',
        'roof': 'R',
        'villa': 'V',
        'lake': 'L',
        'corner': 'C'
    };
    return keywords
        .map(k => map[k.toLowerCase()])
        .filter(Boolean);
  }

  /**
   * BULK OUTREACH — enqueues one WhatsApp job per recipient onto the
   * whatsapp_message_queue. The dispatch worker (app/(en)/api/cron/whatsapp-dispatch)
   * drains it under the real constraints: 4 numbers, 30 msgs/number per 2-hour
   * window, 12pm–8pm Africa/Cairo, 480/day. This replaces the previous
   * fire-and-forget n8n webhook ('bulk-owner-outreach') that had no template.
   */
  static async dispatchBulkOwnerOutreach(
    recipients: Array<{ id?: string; phone?: string; whatsapp?: string; customMessage?: string; name?: string; compound?: string; price?: number; bedrooms?: number }>,
  ) {
    logger.info(`🚀 Queuing bulk WhatsApp outreach for ${recipients.length} recipients...`);
    const MAX_DAILY_LIMIT = 480;

    const queueToProcess = recipients.slice(0, Math.min(recipients.length, MAX_DAILY_LIMIT));

    let queued = 0;
    let skippedNoPhone = 0;

    for (const r of queueToProcess) {
      const toPhone = r.phone || r.whatsapp;
      if (!toPhone) {
        skippedNoPhone++;
        continue;
      }
      const body =
        r.customMessage ||
        this.formatWhatsAppMessage({
          compound: r.compound || '',
          price: r.price || 0,
          bedrooms: r.bedrooms || 0,
        });

      await enqueueWhatsAppJob({
        purpose: 'general-outreach',
        toPhone,
        body,
        leadId: r.id,
      });
      queued++;
    }

    return {
      status: 'queued',
      totalDispatched: queued,
      skippedNoPhone,
      remainingInQueue: Math.max(0, recipients.length - queueToProcess.length),
    };
  }
}

