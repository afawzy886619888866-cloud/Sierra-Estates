import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { insertRecord, insertRecordMinimal, listRecords } from '@sierra-estates/db';
import { buildSierraCodeMetadata } from '@/lib/services/coding-algorithm';
import { WhatsAppParserService } from '@/lib/services/WhatsAppParserService';
import { WhatsAppConversationalService } from '@/lib/services/WhatsAppConversationalService';
import { OrchestratorService } from '@/lib/services/orchestrator';
import { GoogleSheetsSync } from '@/lib/services/sheets-sync';
import { GoogleAIService } from '@/lib/server/google-ai';
import { LEILA_PROMPT } from '@/lib/prompts';
import { logger } from '@/lib/logger';
import { verifySharedSecret } from '@/lib/server/webhook-auth';
import {
  extractWhatsAppSender,
  senderDisplay,
  type WhatsAppSender,
} from '@/lib/services/whatsapp-sender';
import { soulRemember } from '@/lib/memory/broker-soul';
import {
  buildCanonicalPayloadFromParsed,
  upsertCanonicalListing,
  type UpsertResult,
} from '@/lib/services/inventory/ingest-bridge';
import { mempalace } from '@sierra-estates/memory-engine';
import { eccMemory } from '@/lib/eccMemoryEngine';
import { evaluatePropertyValuation } from '@/lib/valuationArbitrageEngine';
import { sharedPubSub } from '@/lib/pubsub';
import { NEW_CAIRO_COMPOUNDS } from '@/components/Maps/compounds-data';

import { AugustOwnersAgentService } from '@/lib/services/AugustOwnersAgentService';

function verifyWebhookSecret(req: NextRequest) {
  return verifySharedSecret(req, {
    header: 'x-sbr-secret-key',
    secret: process.env.SBR_SECRET_KEY,
    name: 'SBR_SECRET_KEY',
  });
}

const extractRawMessage = (body: Record<string, any>) =>
  body.message ||
  body.text ||
  body.data?.message?.text ||
  body.data?.text ||
  body.Body ||
  body.content ||
  body.payload?.message ||
  '';

const extractGroup = (body: Record<string, any>) =>
  body.groupName ||
  body.group ||
  body.chatName ||
  body.data?.groupName ||
  body.To ||
  'Direct Message';

const buildListingDocument = (
  rawMessage: string,
  sender: WhatsAppSender,
  group: string,
  parsed: any
) => {
  const isListing = parsed?.isListing === true;
  
  // Use the pre-calculated sierraCode if available, else build it
  const metadata = isListing && parsed?.price
    ? buildSierraCodeMetadata({
        compound: parsed.compound,
        locationCode: parsed.compound,
        rooms: parsed.bedrooms,
        furnishingStatus: parsed.finishing || parsed.furnishingStatus,
        price: parsed.price,
        currency: parsed.currency || 'EGP',
        features: parsed.matchingKeywords,
      })
    : null;

  return {
    rawMessage,
    sourceGroup: group,
    sourcePlatform: 'whatsapp' as const,
    // sender_info is a person, not a conversation: the group JID lives in
    // source_group. sender_phone / sender_name are what later readers (and the
    // promotion to `listings`) take the owner contact from.
    senderInfo: senderDisplay(sender),
    senderPhone: sender.phone,
    senderName: sender.name,
    sourceMessageId: sender.messageId,
    extractedData: {
      sender: { phone: sender.phone, name: sender.name },
      compound: parsed?.compound,
      propertyType: parsed?.type || parsed?.propertyType,
      bedrooms: parsed?.bedrooms,
      price: parsed?.price,
      currency: parsed?.currency || 'EGP',
      area: parsed?.area,
      finishingType: parsed?.finishing || parsed?.finishingType,
      furnishingStatus: metadata?.furnishingStatus || parsed?.furnishingStatus,
      phoneNumber: parsed?.phoneNumber,
      urgencyScore: parsed?.urgencyScore,
      sentiment: parsed?.sentiment,
      matchingKeywords: parsed?.matchingKeywords || [],
      features: metadata?.featureCodes || [],
      sierraCode: parsed?.sierraCode || metadata?.code,
    },
    intelligence: {
      code: parsed?.sierraCode || metadata?.code || '',
      locationCode: metadata?.locationCode || parsed?.compound || '',
      furnishingStatus: metadata?.furnishingStatus || 'U',
      normalizedPrice: metadata?.normalizedPrice || parsed?.price || 0,
      currency: metadata?.currency || 'EGP',
      featureCodes: metadata?.featureCodes || [],
      urgencyScore: parsed?.urgencyScore || 0,
      sentiment: parsed?.sentiment || 'neutral',
      matchingKeywords: parsed?.matchingKeywords || [],
      parserVersion: 'whatsapp-ingest/v2-unified',
      lastUpdatedAt: new Date().toISOString(),
    },
    status: isListing ? 'parsed' : 'new',
    isVerified: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    orchestrationState: {
      stage: isListing ? 'S2' : 'S1',
      status: isListing ? 'completed' : 'pending',
      engineVersion: 'whatsapp-ingest/v2-unified',
      lastTriggeredAt: new Date().toISOString(),
    },
  };
};

export async function POST(req: NextRequest) {
  const denied = verifyWebhookSecret(req);
  if (denied) return denied;

  try {
    const body = await req.json() as Record<string, any>;
    const rawMessage = extractRawMessage(body);
    const sender = extractWhatsAppSender(body);
    const group = extractGroup(body) || sender.groupJid || 'Direct Message';

    if (!rawMessage || typeof rawMessage !== 'string') {
      return NextResponse.json({ success: false, error: 'No valid message content found.' }, { status: 400 });
    }

    // Idempotency: webhook providers retry on timeout, which would otherwise
    // create duplicate broker_listings and re-run the pipeline. Short-circuit
    // on an exact (sender + message) repeat before spending an AI parse call.
    // The person is the dedupe key when the payload names one; the group is
    // the fallback, never the person's stand-in.
    const senderKey = sender.phone ?? sender.groupJid ?? 'unknown';
    const dedupeHash = createHash('sha1').update(`${senderKey}|${rawMessage}`).digest('hex');
    const existing = await listRecords<{ id: string }>('broker_listings', {
      where: [{ column: 'dedupeHash', value: dedupeHash }],
      limit: 1,
    });
    if (existing.length > 0) {
      return NextResponse.json({
        success: true,
        deduped: true,
        id: existing[0].id,
        orchestration: 'Duplicate ignored',
      });
    }

    // Check if the message is from the August Owners group
    if (AugustOwnersAgentService.isAugustOwnersGroup(group) || body.isAugustGroup === true) {
      const augustResult = await AugustOwnersAgentService.processGroupMessage({
        rawMessage,
        sender: senderDisplay(sender),
        group,
        groupId: body.groupId || body.chatId,
        media: body.media,
      });

      return NextResponse.json({
        success: true,
        channel: 'august_owners_group',
        result: augustResult,
      });
    }

    // ── Client-request router (Rules 1.1) ──────────────────────────────────
    // The ChatListingRouter's CASE B (listing extraction/insert) runs BEFORE
    // the canonical G2 pipeline below and inserts its own `listings` row for
    // every broker listing message — double-inserting what the canonical
    // path (dupeCheckHash dedupe + §21 staging) already handles. The router
    // is therefore gated to client_request messages ONLY: requests are its
    // net-new capability (Client_Requests sheet + client_requests table);
    // listing messages keep flowing through the canonical pipeline. The
    // router's dedupe (Rule 2, phone/price) remains available for its own
    // inserts the day client-request handling is extended.
    const { ChatListingRouter } = await import('@/lib/services/ChatListingRouter');
    if (ChatListingRouter.isClientRequest(rawMessage)) {
      const chatResult = await ChatListingRouter.processChatMessage({
        rawMessage,
        senderPhone: sender.phone,
        senderName: sender.name,
        sourceGroup: group,
        mediaUrls: body.mediaUrls || (body.media?.url ? [body.media.url] : []),
      });

      if (chatResult.category === 'client_request') {
        return NextResponse.json({
          success: true,
          category: 'client_request',
          requestCode: chatResult.referenceCode,
          targetSheets: chatResult.targetSheets,
          orchestration: 'Isolated to Client_Requests sheet and Supabase client_requests table',
        });
      }
    }

    const parsed = await WhatsAppParserService.parseMessage(rawMessage);

    // ── Canonical inventory (G2 wiring, 2026-10-19) ─────────────────────────────
    // Every parsed listing whose §21 mandatory fields are complete enters the
    // canonical `listings` table through InventoryDomainService — fingerprinted
    // (dupe_check_hash), lifecycle-tracked (draft for scrapes) and DB-minted
    // code (migration 031 trigger). Runs BEFORE the staging insert so a DB
    // failure here fails the request (500 → provider retry) instead of leaving
    // canonical inventory silently missing. Incomplete listings are skipped
    // honestly: the broker_listings staging row below keeps the raw evidence.
    let canonical: UpsertResult | null = null;
    if (parsed?.isListing === true) {
      const payload = buildCanonicalPayloadFromParsed(
        parsed,
        rawMessage,
        sender.messageId ? `whatsapp:message:${sender.messageId}` : `whatsapp:dedupe:${dedupeHash}`,
      );
      if (payload) {
        // Owner contact is copied onto the listing at promotion, from the row
        // that carried it. Absent stays absent: no stand-in number or name.
        canonical = await upsertCanonicalListing('whatsapp_scrape', payload, {
          extraColumns: {
            ...(sender.phone ? { ownerPhone: sender.phone } : {}),
            ...(sender.name ? { ownerName: sender.name } : {}),
          },
        });
        logger.info(
          `[WhatsApp Ingest] Canonical ${canonical.action} for fingerprint ${canonical.fingerprint}`,
        );
        // Super Broker Memory: the ingest engine remembers what it saw so
        // every other agent recalls the listing signal. Subject stays abstract
        // (fingerprint/code) — no phone numbers (privacy lock ③).
        try {
          await soulRemember({
            agent: 'whatsapp-ingest',
            kind: 'observation',
            scope: 'unit',
            subject: `listing:${canonical.fingerprint}`,
            content:
              `WhatsApp listing ${canonical.action}: ${parsed.compound || 'compound unspecified'}, ` +
              `${parsed.bedrooms || 0}BR, ${parsed.price || 'price unspecified'} ${parsed.currency || 'EGP'}.`,
            importance: 3,
            confidence: 0.75,
            source: 'whatsapp-station',
            metadata: { canonicalAction: canonical.action, fingerprint: canonical.fingerprint },
          });
        } catch (soulErr) {
          logger.warn('[WhatsApp Ingest] Soul remember skipped:', (soulErr as Error).message);
        }
      }
    }
    
    let leilaReply = null;
    if (parsed && !parsed.isListing) {
      try {
        const conversationalResponse = await WhatsAppConversationalService.processDirectMessage(rawMessage, sender.phone ?? '');
        leilaReply = {
          text: conversationalResponse.trim(),
          isVIP: conversationalResponse.includes('VIP') || conversationalResponse.includes('Portfolio Manager')
        };
      } catch (err) {
        logger.warn('[WhatsApp Ingest] Hermes conversational response generation failed, falling back to scribe:', err);
        try {
          const responseText = await GoogleAIService.generateContent(
            'SCRIBE', 'S1-WhatsApp-Intake',
            {
              system: LEILA_PROMPT.system,
              user: rawMessage
            },
            { model: process.env.GEMINI_MODEL || 'gemini-3.5-flash', temperature: 0.3 }
          );
          
          leilaReply = {
            text: responseText.replace('[VIP_ALERT_TRIGGER]', '').trim(),
            isVIP: responseText.includes('[VIP_ALERT_TRIGGER]')
          };
        } catch (fallbackErr) {
          logger.warn('[WhatsApp Ingest] Leila response generation fallback failed:', fallbackErr);
        }
      }
    }

    const listing = buildListingDocument(rawMessage, sender, group, parsed);
    // NO ROW BACK (2027-01-01). insertRecord returned the whole broker_listings
    // row - 1,126 bytes average, ~159 an hour - for a caller that only needs the
    // id to link the raw message to the unit. The id is minted here instead.
    const brokerListingId = (listing as { id?: string }).id ?? crypto.randomUUID();
    await insertRecordMinimal('broker_listings', {
      ...listing,
      id: brokerListingId,
      dedupeHash,
      // Durable link from the raw message to the unit it became. The reverse
      // link is sources.whatsapp.ref on the listing (sourceRef above).
      canonicalListingId: canonical?.id ?? null,
    });
    const docRef = { id: brokerListingId };

    // Index into MemPalace listings room
    try {
      if (parsed?.isListing === true) {
        const compoundName = parsed.compound ? String(parsed.compound) : 'unspecified';
        mempalace.store({
          id: `listing-${docRef.id}`,
          room: 'listings',
          drawer: compoundName,
          content: `[${listing.extractedData?.sierraCode || 'SE-UNIT'}] ${compoundName} - ${parsed.bedrooms || 0}BR ${parsed.finishing || ''} | ${parsed.price || 0} ${parsed.currency || 'EGP'} | Sender: ${sender.phone ?? sender.name ?? 'unknown'}`,
          metadata: {
            docId: docRef.id,
            compound: parsed.compound || null,
            price: parsed.price,
            bedrooms: parsed.bedrooms,
            sierraCode: listing.extractedData?.sierraCode || null,
            sourceGroup: group,
            sender: sender.phone,
            senderName: sender.name,
          },
          timestamp: new Date().toISOString(),
        });
      }
    } catch (memErr) {
      logger.warn('[WhatsApp Ingest] MemPalace store error:', memErr);
    }

    // ── ECC Memory & Broker Intelligence (HARV-030-002) ─────────────────────────
    let isHotDeal = false;
    let priceDropResult: { dropPct: number; isHotDeal: boolean } | null = null;
    try {
      if (parsed?.isListing === true) {
        const sierraCode = listing.extractedData?.sierraCode || null;
        const brokerContact = parsed.brokerPhone || sender.phone || undefined;

        // 1. Maintain entity graph profile for listing broker. The graph is
        // durable in the records layer now: hydrate before reading it, so the
        // price history below is the real history and not this isolate's.
        await eccMemory.hydrate();
        if (brokerContact) {
          eccMemory.upsertEntity({
            id: brokerContact,
            type: 'broker',
            name: parsed.brokerName || 'WhatsApp Broker',
            contact: brokerContact,
            compound: parsed.compound || undefined,
            tags: ['whatsapp_broker', parsed.compound ? `compound:${parsed.compound}` : ''].filter(Boolean),
            lastUpdated: new Date().toISOString(),
          });
        }

        // 2. Automated price-reduction & historical tracking
        if (sierraCode && parsed.price) {
          const currentPrice = Number(parsed.price);
          const existingEntity = eccMemory.getEntity(sierraCode);
          const previousPrice = existingEntity?.historicalPrices?.length
            ? existingEntity.historicalPrices[existingEntity.historicalPrices.length - 1].price
            : null;

          if (previousPrice && previousPrice > currentPrice) {
            priceDropResult = eccMemory.trackPriceReduction(
              sierraCode,
              previousPrice,
              currentPrice,
              group || 'WhatsApp Broker Group',
              brokerContact || sender.phone || 'unknown'
            );
            isHotDeal = priceDropResult.isHotDeal;
            if (isHotDeal) {
              logger.info(`🔥 [ECC Memory] Hot deal detected on ${sierraCode}: ${priceDropResult.dropPct}% reduction!`);
            }
          }

          // Record unit in entity graph with historical price tracking
          eccMemory.upsertEntity({
            id: sierraCode,
            type: 'property',
            compound: parsed.compound || undefined,
            historicalPrices: [{
              price: currentPrice,
              timestamp: new Date().toISOString(),
              source: group || 'WhatsApp Harvester',
            }],
            tags: ['harvested_listing', parsed.dealType || 'Sale'],
            lastUpdated: new Date().toISOString(),
          });
        }

        // 3. Valuation & Arbitrage Comps Analyzer
        if (parsed.price) {
          try {
            const valuation = evaluatePropertyValuation({
              property_type: parsed.unitType || 'residential',
              transaction_type: parsed.dealType === 'Rent' ? 'Rent' : 'Sale',
              offered_purchase_price: parsed.dealType !== 'Rent' ? Number(parsed.price) : undefined,
              offered_rent: parsed.dealType === 'Rent' ? Number(parsed.price) : undefined,
              size_sqm: parsed.areaSqm ? Number(parsed.areaSqm) : undefined,
              location: parsed.compound || undefined,
            });

            if (valuation.investment_metrics?.is_arbitrage_play) {
              eccMemory.recordEpisode({
                type: 'arbitrage_detected',
                entityId: sierraCode || `unit-${docRef.id}`,
                actor: 'Sierra Valuation Engine',
                summary: `Arbitrage opportunity: ${valuation.verdict} (${valuation.investment_metrics.arbitrage_alert || 'High yield'})`,
                data: {
                  verdict: valuation.verdict,
                  metrics: valuation.investment_metrics,
                  price: parsed.price,
                },
              });
            }
          } catch (valErr) {
            logger.warn('[WhatsApp Ingest] Valuation analysis warning:', valErr);
          }

          // The episode and entity writes above are queued, not awaited: wait
          // for them here so a webhook response cannot drop them with the
          // isolate. They are durable rows now, not lines in a local file.
          await eccMemory.flush();
        }

        // 4. Publish sanitized real-time opportunity event to SSE stream (HARV-030-003)
        try {
          const matchedCompound = parsed.compound
            ? NEW_CAIRO_COMPOUNDS.find(
                (c) =>
                  c.nameEn.toLowerCase() === String(parsed.compound).toLowerCase() ||
                  c.nameAr === parsed.compound ||
                  c.code.toLowerCase() === String(parsed.compound).toLowerCase() ||
                  String(parsed.compound).toLowerCase().includes(c.nameEn.toLowerCase())
              )
            : null;

          // Zero PII: Strictly omit sender phone, personal broker name, or phone numbers
          await sharedPubSub.publishHarvesterEvent({
            id: sierraCode || `unit-${docRef.id}`,
            compound: parsed.compound ? String(parsed.compound) : 'Unspecified Compound',
            type: parsed.unitType || 'Property',
            price: Number(parsed.price) || 0,
            areaSqm: parsed.areaSqm ? Number(parsed.areaSqm) : undefined,
            pricePerSqm:
              parsed.areaSqm && parsed.price
                ? Math.round(Number(parsed.price) / Number(parsed.areaSqm))
                : undefined,
            mode: parsed.dealType === 'Rent' ? 'rent' : 'sale',
            discountPct: priceDropResult?.dropPct,
            hotDeal: isHotDeal,
            lat: matchedCompound?.lat,
            lng: matchedCompound?.lng,
          });
        } catch (pubErr) {
          logger.warn('[WhatsApp Ingest] Failed to publish harvester opportunity event:', pubErr);
        }
      }
    } catch (eccErr) {
      logger.warn('[WhatsApp Ingest] ECC intelligence error:', eccErr);
    }

    // Dual-Ingestion: Also append to Google Sheets Master Log
    try {
      await GoogleSheetsSync.appendRow('Leads', {
        id: docRef.id,
        sender: senderDisplay(sender),
        senderPhone: sender.phone,
        group,
        isListing: parsed?.isListing ? 'YES' : 'NO',
        content: rawMessage,
        date: new Date().toISOString()
      });
    } catch (e) {
      logger.warn('[WhatsApp Ingest] Google Sheets Dual-Ingest fell back to retry queue', e);
    }

    // Trigger the orchestration pipeline relay in the background
    OrchestratorService.runPipeline(docRef.id, 'brokerListings')
      .then(() => logger.info(`[WhatsApp Ingest] Triggered pipeline for ${docRef.id}`))
      .catch((err: any) => logger.error(`[WhatsApp Ingest] Pipeline error for ${docRef.id}`, err));

    return NextResponse.json({
      success: true,
      id: docRef.id,
      isListing: parsed?.isListing === true,
      sierraCode: listing.extractedData?.sierraCode || null,
      canonical: canonical ? { id: canonical.id, action: canonical.action, fingerprint: canonical.fingerprint } : null,
      sender: { phone: sender.phone, name: sender.name },
      isHotDeal,
      priceDrop: priceDropResult,
      orchestration: parsed?.isListing === true ? 'S1-S2 completed' : 'Stored for manual review',
      leilaReply
    });
  } catch (error: any) {
    logger.error(`[WhatsApp Ingest Error]: ${error?.message || error}\n${error?.stack || ''}`);
    return NextResponse.json(
      {
        success: false,
        error: 'Internal Server Error',
        details: error?.message,
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    status: 'active',
    service: 'Sierra Estates WhatsApp Ingest Gateway',
  });
}
