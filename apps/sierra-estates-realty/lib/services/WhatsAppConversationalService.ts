import { GoogleGenerativeAI } from "@google/generative-ai";
import { getRecord, insertRecord, listRecords, updateRecord, upsertRecord } from "@sierra-estates/db";
import { COLLECTIONS } from "../models/schema";
import { logger } from '@/lib/logger';
import { sharedMemory } from '@sierra-estates/memory-engine';
import { SIERRA_BLUE_SYSTEM_PROMPT, SIERRA_BLUE_FALLBACK_MESSAGE } from '@/lib/prompts/sierra_blue_bot';
import { routeChatCompletion, type ChatMessage as RouterChatMessage } from '@/lib/llm/agent-router';
import { soulContext, soulRemember } from '@/lib/memory/broker-soul';
import { getNlpPlaybookContext } from '@/lib/services/NlpMemoryService';
import { parseRequest } from '@/lib/whatsapp/hormuz/intent';
import { checkGrounded } from '@/lib/whatsapp/hormuz/guard';
import { holdingFor } from '@/lib/whatsapp/hormuz/holding-copy';

const API_KEY = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY || "";
const genAI = API_KEY ? new GoogleGenerativeAI(API_KEY) : null;

function redactPhonesForSoul(text: string): string {
  return text.replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[redacted-phone]');
}

interface ECCMessage {
  role: 'user' | 'model';
  content: string;
  timestamp: any;
}

interface StakeholderRow {
  id: string;
  fullName?: string;
  summaryNotes?: string;
  aiProfiling?: Record<string, any>;
}

/** The lead row for a phone number, or null. `phone` is not unique in the
 *  schema, so the most recent match wins — same as Firestore's single doc. */
async function findStakeholderByPhone(phone: string): Promise<StakeholderRow | null> {
  const rows = await listRecords<StakeholderRow>(COLLECTIONS.stakeholders, {
    where: [{ column: 'phone', value: phone }],
    orderBy: { column: 'createdAt', ascending: false },
    limit: 1,
  });
  return rows[0] ?? null;
}

export class WhatsAppConversationalService {
  private static readonly SYSTEM_PROMPT = SIERRA_BLUE_SYSTEM_PROMPT;

  /**
   * Processes a direct message using OpenClaw Soul, API Factory, and ECC Memory.
   */
  static async processDirectMessage(message: string, sender: string): Promise<string> {
    try {
      // Keyed by phone number, as the Firestore document was.
      const chat = await getRecord<{ messages?: ECCMessage[] }>(
        'whatsapp_conversations',
        sender,
        'phone_number'
      );
      const history: ECCMessage[] = chat?.messages || [];

      // We only want the last 15 messages for context window efficiency (ECC short-term memory)
      const recentHistory = history.slice(-15);

      // Build Gemini History Format
      const geminiHistory = recentHistory.map(msg => ({
        role: msg.role,
        parts: [{ text: msg.content }],
      }));

      // Unified Memory: Fetch Stakeholder Profile, Soul Context & Inject RAG Inventory Context
      const cleanPhone = sender.replace(/[^0-9+]/g, '');
      const [stakeholder, soulBlock] = await Promise.all([
        findStakeholderByPhone(cleanPhone),
        soulContext(message, { limit: 5 }).catch(() => ''),
      ]);

      let dynamicSystemPrompt = this.SYSTEM_PROMPT;

      if (soulBlock) {
        dynamicSystemPrompt += `\n\nOPENCLAW SUPER BROKER SOUL:\n${soulBlock}`;
      }

      const nlpBlock = getNlpPlaybookContext(message, 3);
      if (nlpBlock) {
        dynamicSystemPrompt += `\n\n${nlpBlock}`;
      }

      // The client's own words come first, the stored profile second.
      //
      // Until 28 Dec the inventory block was injected only when a stakeholder
      // row already existed, so a person messaging for the first time - most of
      // them - reached the model with no unit data at all, while the prompt told
      // it to fill in the code and the price. That is where invented numbers
      // came from. The block now goes in for every message that asks something
      // about a unit, and the criteria come from the message itself.
      const parsed = parseRequest(message, []);
      const prefs = stakeholder?.aiProfiling?.preferences ?? {};
      const compound = parsed.compound || prefs.compound;
      const unitType = parsed.propertyType || prefs.unitType;
      const budget = parsed.budgetMax || prefs.budget;

      if (stakeholder) {
        dynamicSystemPrompt += `\n\nCLIENT CONTEXT (MEMORY):\n- Name: ${stakeholder.fullName || 'Unknown'}\n- Budget: ${budget || 'Unknown'} EGP\n- Preferences: ${compound || 'Any compound'}, ${unitType || 'any unit'}\n- AI Notes: ${stakeholder.summaryNotes || 'New lead'}`;
      }

      const { RagInventoryService } = await import('./rag-inventory-service');
      const inventory = await RagInventoryService.getMatchedInventoryContext(budget, compound, unitType);
      const inventoryUnits = inventory.units;
      dynamicSystemPrompt += `\n\n${inventory.context}`;

      logger.info(`💬 [OpenClaw+WhatsApp] Generating AI response for ${sender} via API Factory...`);

      // 1. Primary: API Factory (admin-ordered free LLM router with priority + health + failover)
      let replyText = '';
      try {
        const routerMessages: RouterChatMessage[] = [
          { role: 'system', content: dynamicSystemPrompt },
          ...recentHistory.map((m): RouterChatMessage => ({
            role: m.role === 'model' ? 'assistant' : 'user',
            content: m.content,
          })),
          { role: 'user', content: message },
        ];
        const routed = await routeChatCompletion({
          agent: 'openclaw-whatsapp',
          task: 'whatsapp-dm',
          messages: routerMessages,
          temperature: 0.7,
          maxTokens: 300,
        });
        if (routed.ok && routed.content.trim()) {
          replyText = routed.content.trim();
          logger.info(`✅ [OpenClaw+WhatsApp] Served via API Factory (${routed.provider}/${routed.model})`);
        }
      } catch (routerErr: any) {
        logger.warn(`[ConversationalService] API Factory routing skipped: ${routerErr?.message}`);
      }

      // 2. Fallback: Direct Gemini SDK when API Factory has no active/keyed providers
      if (!replyText && genAI) {
        const modelName = process.env.AI_MODEL || process.env.GEMINI_MODEL || "gemini-2.5-flash";
        const model = genAI.getGenerativeModel({ model: modelName, systemInstruction: dynamicSystemPrompt });
        const chatSession = model.startChat({
          history: geminiHistory,
          generationConfig: {
            maxOutputTokens: 250,
            temperature: 0.7,
          },
        });

        const aiPromise = (async () => {
          const result = await chatSession.sendMessage(message);
          return result.response.text();
        })();

        const timeoutPromise = new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error('AI response timed out')), 8000)
        );

        try {
          replyText = await Promise.race([aiPromise, timeoutPromise]);
        } catch (err: any) {
          logger.warn(`[ConversationalService] Primary Gemini fallback: ${err?.message}`);
          try {
            const fallbackModel = genAI.getGenerativeModel({ model: process.env.GEMINI_MODEL || "gemini-2.5-flash", systemInstruction: dynamicSystemPrompt });
            const fallbackRes = await fallbackModel.generateContent(message);
            replyText = fallbackRes.response.text();
          } catch {
            replyText = SIERRA_BLUE_FALLBACK_MESSAGE;
          }
        }
      }

      if (!replyText) {
        logger.error("❌ [ConversationalService] Both API Factory and Gemini are unavailable.");
        replyText = SIERRA_BLUE_FALLBACK_MESSAGE;
      }

      // THE LAST THING BEFORE WORDS LEAVE THE BUILDING.
      //
      // Every number in the reply has to be traceable to a row that was read
      // for this message. If one is not, the reply becomes the handoff line and
      // Ahmed hears about it. A blocked reply is a handoff, never a
      // slightly-wrong message to a client.
      const language: 'ar' | 'en' = parsed.language;
      const holdingLine = holdingFor('out_of_scope', language);
      let handoffReason: string | null = null;

      const grounding = checkGrounded(replyText, inventoryUnits);
      if (!grounding.grounded) {
        logger.warn(`[WhatsApp] guard blocked a reply to ${sender}: ${grounding.detail}`);
        replyText = holdingLine;
        handoffReason = 'guard_blocked';
      } else if (replyText.trim() === holdingLine.trim()) {
        // The model chose to hand over. Same promise, and Ahmed still has to
        // know it happened: an unannounced handoff is a promise nobody keeps.
        handoffReason = 'data_does_not_answer';
      }

      if (handoffReason) {
        try {
          const { TelegramAlertService } = await import('./telegram-alert-service');
          await TelegramAlertService.sendSystemAlert(
            'whatsapp_handoff',
            `Handoff (${handoffReason})\nPhone: ${cleanPhone}\nClient: ${message.slice(0, 400)}\nReply sent: ${replyText}`,
          );
        } catch (alertErr: any) {
          logger.warn(`[WhatsApp] handoff alert failed: ${alertErr?.message}`);
        }
      }

      // Update ECC Memory
      const newUserMsg: ECCMessage = { role: 'user', content: message, timestamp: new Date().toISOString() };
      const newModelMsg: ECCMessage = { role: 'model', content: replyText, timestamp: new Date().toISOString() };
      
      const updatedMessages = [...history, newUserMsg, newModelMsg];
      
      try {
        await Promise.race([
          upsertRecord('whatsapp_conversations', {
            phoneNumber: sender,
            lastActive: new Date().toISOString(),
            messages: updatedMessages,
          }, 'phone_number'),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Database write timeout')), 2000)),
        ]);
      } catch {
        // Local dev or offline mode
      }

      // Update Shared Memory Bus & OpenClaw Soul for Multi-Agent Pipeline Visibility
      try {
        await sharedMemory.write(
          `conversation:${sender}:last_turn`,
          {
            userMessage: message,
            modelReply: replyText,
            timestamp: new Date().toISOString(),
          },
          { author: 'openclaw', tags: ['whatsapp', 'openclaw', 'conversation', sender] }
        );
        await soulRemember({
          kind: 'event',
          scope: 'client',
          agent: 'openclaw-whatsapp',
          subject: `client:${cleanPhone.slice(-6)}`,
          content: `Client: ${redactPhonesForSoul(message).slice(0, 240)} | OpenClaw Reply: ${redactPhonesForSoul(replyText).slice(0, 280)}`,
          source: 'openclaw-whatsapp',
        }).catch(() => {});
      } catch {}

      logger.info(`✅ AI Response sent and saved to ECC memory & Shared Memory Bus for ${sender}`);

      // Asynchronous Lead Qualification & CRM Upsert (non-blocking)
      this.qualifyAndSyncLead(sender, updatedMessages).catch(err => {
        logger.error(`⚠️ [WhatsAppConversationalService] Lead sync error for ${sender}:`, err);
      });

      return replyText;

    } catch (error) {
      logger.error("❌ Neural Conversation Fallback:", error);
      return `Welcome to Sierra Estates! We received your message: "${message.slice(0, 50)}...". A senior luxury portfolio advisor will connect with you momentarily.`;
    }
  }

  /**
   * Background AI Lead Qualification & CRM Ingestion
   */
  private static async qualifyAndSyncLead(sender: string, messages: ECCMessage[]): Promise<void> {
    if (messages.length < 2) return;

    try {
      const recentHistoryText = messages
        .slice(-10)
        .map(m => `${m.role.toUpperCase()}: ${m.content}`)
        .join('\n');

      // Phase 5 profile (master spec): the full qualification set, split into
      // HARD constraints (budget cap, location, minimum bedrooms, rent-vs-sale)
      // and SOFT preferences (furnishing, finishing, view, pool, move-in date…).
      // Extract both so matching never trades a hard constraint for a soft one.
      const prompt = `Analyze this real estate WhatsApp conversation and extract structured lead intelligence.
CONVERSATION:
${recentHistoryText}

Extract the client's full requirements profile. Distinguish HARD constraints
(non-negotiable: budget ceiling, required location/compound, minimum bedrooms,
buy-vs-rent intent) from SOFT preferences (preferred but flexible: furnishing,
finishing level, view, amenities, move-in date). Never invent values that the
conversation does not state — use null/empty when unknown.

Respond ONLY with a JSON object:
{
  "isQualified": boolean,
  "clientName": string,
  "intent": "buyer" | "seller" | "renter" | "investor" | "general",
  "compound": string,
  "unitType": "apartment" | "villa" | "townhouse" | "duplex" | "penthouse" | "chalet" | "commercial" | "any",
  "budgetEGP": number,
  "minBedrooms": number | null,
  "furnishing": "furnished" | "semi_furnished" | "unfurnished" | "any" | null,
  "moveInDate": string | null,
  "nationality": string | null,
  "specialRequirements": string | null,
  "priorityScore": number (1-100),
  "urgency": "immediate" | "soon" | "casual",
  "summary": string
}`;

      let text = '';
      const routedQualify = await routeChatCompletion({
        agent: 'openclaw-whatsapp',
        task: 'lead-qualification',
        messages: [{ role: 'user', content: prompt }],
        jsonMode: true,
        temperature: 0.2,
        maxTokens: 512,
      }).catch(() => null);

      if (routedQualify?.ok && routedQualify.content) {
        text = routedQualify.content.replace(/```json|```/g, "").trim();
      } else if (genAI) {
        const model = genAI.getGenerativeModel({ model: process.env.AI_MODEL || process.env.GEMINI_MODEL || "gemini-2.5-flash" });
        const res = await model.generateContent(prompt);
        text = (await res.response).text().replace(/```json|```/g, "").trim();
      }

      if (!text) return;
      const intel = JSON.parse(text);

      if (intel.isQualified) {
        const cleanPhone = sender.replace(/[^0-9+]/g, '');
        const existing = await findStakeholderByPhone(cleanPhone);

        // Firestore keyed the lead document by phone number, which made this an
        // upsert for free. `leads.id` is a generated id with `phone` as an
        // ordinary column, so the row is looked up first. Two qualifying
        // messages from the same unknown number arriving together could both
        // insert; the intake routes have always had that same race.
        const leadData = {
          fullName: intel.clientName && intel.clientName !== 'unknown'
            ? intel.clientName
            : (existing?.fullName || `WhatsApp Client (${cleanPhone.slice(-4)})`),
          phone: cleanPhone,
          channel: 'whatsapp',
          status: 'qualified',
          leadScore: intel.priorityScore || 70,
          summaryNotes: intel.summary,
          // `intent` and `preferences` are not columns; they live in the
          // ai_profiling JSONB alongside whatever profiling already wrote.
          aiProfiling: {
            ...(existing?.aiProfiling ?? {}),
            intent: intel.intent,
            preferences: {
              compound: intel.compound || 'Any',
              unitType: intel.unitType || 'any',
              budget: intel.budgetEGP || 0,
              urgency: intel.urgency || 'soon',
              // Phase 5 gap-fill: bedrooms / furnishing / move-in /
              // nationality / special requirements were previously never
              // captured, silently dropping qualification context.
              minBedrooms: intel.minBedrooms ?? null,
              furnishing: intel.furnishing ?? null,
              moveInDate: intel.moveInDate ?? null,
              nationality: intel.nationality ?? null,
              specialRequirements: intel.specialRequirements ?? null,
            },
          },
        };

        if (existing) {
          await updateRecord(COLLECTIONS.stakeholders, existing.id, leadData);
        } else {
          await insertRecord(COLLECTIONS.stakeholders, leadData);
        }
        logger.info(`🎯 [CRM] Upserted WhatsApp lead for ${cleanPhone} (Score: ${intel.priorityScore})`);

        // Broadcast qualified lead intelligence to SharedMemoryBus for all 5 agents (Liela, Sierra, OpenClaw, Hermes, Closer)
        await sharedMemory.write(
          `lead:${cleanPhone}:intelligence`,
          leadData,
          { author: 'liela', tags: ['lead_intel', 'qualified', cleanPhone] }
        );

        // If high priority (Score >= 80 or budget >= 15M EGP), notify Brokers via Telegram
        if (intel.priorityScore >= 80 || (intel.budgetEGP && intel.budgetEGP >= 15000000)) {
          const { TelegramAlertService } = await import('./telegram-alert-service');
          await TelegramAlertService.sendVipMatchAlert({
            leadName: leadData.fullName,
            propertyTitle: `${intel.compound || 'Luxury Compound'} (${intel.unitType || 'Prime Asset'})`,
            matchScore: intel.priorityScore,
            budget: intel.budgetEGP ? `${(intel.budgetEGP / 1000000).toFixed(1)}M EGP` : 'Flexible / High Net Worth',
            proposalUrl: `https://admin.sierra-estates.net/leads`,
            roi: 'High Propensity'
          });
        }
      }
    } catch (err) {
      logger.warn(`Could not qualify lead for ${sender}:`, err);
    }
  }
}
