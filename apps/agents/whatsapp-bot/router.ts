/**
 * WhatsApp Bot Router - Sierra Estates
 * 
 * This is the central dispatcher for all incoming WhatsApp messages.
 * It determines which agent should handle each message and coordinates
 * the full response pipeline:
 * 
 *   Liela  ← first contact / triage / direct assist
 *   Sierra ← property search / analysis / recommendations
 *   OpenClaw ← property data lookup / verification
 *   Hermes ← message formatting / delivery / routing
 *   CloserAgent ← deals stage 7-9 / signing
 * 
 * Flow:
 *   1. Incoming WhatsApp message
 *   2. Router classifies intent
 *   3. Routes to Liela (always first for new clients)
 *   4. Liela may request Sierra for property search
 *   5. Sierra calls OpenClaw for data
 *   6. Sierra returns recommendations to Liela
 *   7. Liela formats response via Hermes
 *   8. Hermes delivers to WhatsApp
 */

import { AgentOrchestrator } from '@sierra-estates/agents-core'
import { sharedMemory, memoryEngine, brainRAG } from '@sierra-estates/memory-engine'
import { stripWhatsAppSuffix } from './phone'
import { buildListingsDigest, type ListingFetchResult } from './property-finder'
import { defaultJiraService } from './jira-service'
import {
  isGroupMessage,
  enforceGroupReplyPrivacy,
  forwardPrivateLeadToAhmed,
} from './group-privacy'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface IncomingMessage {
  from: string           // WhatsApp phone number e.g. "201012345678@c.us"
  body: string           // Message text
  groupName?: string     // "Direct Message" or group name
  timestamp: number      // Unix timestamp
  messageId?: string
}

export interface RouteDecision {
  primaryAgent: 'liela' | 'sierra' | 'hermes' | 'openclaw' | 'closer' | 'human'
  supportingAgents: string[]
  intent: MessageIntent
  urgency: 'low' | 'medium' | 'high' | 'critical'
}

export type MessageIntent =
  | 'greeting'
  | 'property_inquiry'      // Asking about a specific property code
  | 'property_search'       // Looking for properties matching criteria
  | 'viewing_request'       // Wants to schedule a viewing
  | 'price_inquiry'         // Asking about price
  | 'availability_check'    // Is [X] available?
  | 'follow_up'             // Following up on previous conversation
  | 'complaint'             // Expressing frustration / complaint
  | 'closing'               // Ready to sign / close
  | 'general_info'          // General question about the company
  | 'owner_offering'        // Property owner adding/selling/renting unit
  | 'unknown'

// ─────────────────────────────────────────────────────────────────────────────
// Intent Classifier
// ─────────────────────────────────────────────────────────────────────────────

// Our codes have three or more hyphen groups: SE-SL-MIV-101, MV-BD-3N-110K,
// NC-HDP-APT-F3-175M, SE-SL-HYD-9768. The old pattern required the legacy
// SE-123456 shape, so a question about a real code fell outside the code path.
const PROPERTY_CODE_PATTERN = /\b[A-Z]{2,4}(?:[- ][A-Z0-9]{1,7}){2,}\b/i

/**
 * The reply language follows the client, not the code. Both prompts used to say
 * "in Egyptian Arabic" outright, so an English message got an Arabic answer.
 */
function replyLanguageName(text: string): string {
  return /[\u0600-\u06FF]/.test(text) ? 'Egyptian Arabic' : 'English'
}

const INTENT_PATTERNS: Array<{ intent: MessageIntent; patterns: RegExp[] }> = [
  {
    intent: 'owner_offering',
    patterns: [/مالك|ملاك|عندي شقة|عندي فيلا|عايز ابيع|عايز أبيع|عايز أأجر|للإيجار|للايجار|للبيع|للبدل/i],
  },
  {
    intent: 'closing',
    patterns: [/عقد|contract|توقيع|sign|هاخد|confirmed|بدفع|دفع|عربون|حجز|deposit|downpayment/i],
  },
  {
    intent: 'viewing_request',
    patterns: [/معاينة|مشاهدة|اشوف|أزور|ازور|viewing|visit|زيارة|موعد/i],
  },
  {
    intent: 'price_inquiry',
    patterns: [/سعر|price|كام|بكام|ايجار|rent|تمن/i],
  },
  {
    intent: 'availability_check',
    patterns: [
      /متاح|available|فاضي|فاضية|موجود/i,
      new RegExp(PROPERTY_CODE_PATTERN.source + '\\s*(متاح|available|فاضي|فاضية|موجود)', 'i'),
      new RegExp('(متاح|available|فاضي|فاضية|موجود).*' + PROPERTY_CODE_PATTERN.source, 'i')
    ],
  },
  {
    intent: 'property_inquiry',
    patterns: [PROPERTY_CODE_PATTERN],
  },
  {
    intent: 'property_search',
    patterns: [/ابحث|عايز|محتاج|أريد|looking for|شقة|فيلا|apartment|villa|غرف|bedroom/i],
  },
  {
    intent: 'complaint',
    patterns: [/مش كويس|زعلان|مشكلة|problem|complaint|disappointed|ما ردوش/i],
  },
  {
    intent: 'greeting',
    patterns: [/^(اهلا|مرحبا|السلام|hi|hello|hey|صباح|مساء).{0,30}$/i],
  },
]


export function classifyIntent(body: string): MessageIntent {
  for (const { intent, patterns } of INTENT_PATTERNS) {
    if (patterns.some((p) => p.test(body))) {
      return intent
    }
  }
  return 'unknown'
}

export function determineUrgency(intent: MessageIntent, history: unknown[]): 'low' | 'medium' | 'high' | 'critical' {
  if (intent === 'closing') return 'critical'
  if (intent === 'complaint') return 'high'
  if (intent === 'owner_offering') return 'high'
  if (intent === 'viewing_request') return 'high'
  if (intent === 'availability_check' || intent === 'property_inquiry') return 'medium'
  if (history.length === 0) return 'medium' // New client always medium+
  return 'low'
}

export function routeMessage(intent: MessageIntent, urgency: string, isNewClient: boolean): RouteDecision {
  // Owner offering properties
  if (intent === 'owner_offering') {
    return {
      primaryAgent: 'openclaw',
      supportingAgents: [],
      intent,
      urgency: 'high',
    }
  }

  // Critical path: ready to close
  if (intent === 'closing') {
    return {
      primaryAgent: 'closer',
      supportingAgents: ['hermes'],
      intent,
      urgency: 'critical',
    }
  }

  // Human escalation for complaints
  if (intent === 'complaint' || urgency === 'critical') {
    return {
      primaryAgent: 'human',
      supportingAgents: ['hermes'],
      intent,
      urgency: 'high',
    }
  }

  // Property data needed
  if (['availability_check', 'property_inquiry', 'property_search', 'price_inquiry'].includes(intent)) {
    return {
      primaryAgent: 'hermes',
      supportingAgents: ['openclaw', 'sierra'],
      intent,
      urgency: urgency as RouteDecision['urgency'],
    }
  }

  // Viewing coordination
  if (intent === 'viewing_request') {
    return {
      primaryAgent: 'hermes',
      supportingAgents: ['openclaw', 'sierra'],
      intent,
      urgency: 'high',
    }
  }

  // Default: Hermes handles with OpenClaw for operations/data
  return {
    primaryAgent: 'hermes',
    supportingAgents: ['openclaw'],
    intent,
    urgency: urgency as RouteDecision['urgency'],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// WhatsApp Bot Router
// ─────────────────────────────────────────────────────────────────────────────

export class WhatsAppBotRouter {
  private orchestrator: AgentOrchestrator
  private listingsProvider?: (message: string, intent: string) => Promise<ListingFetchResult>
  private processedMessages = new Map<string, { response: string; timestamp: number }>()

  constructor(
    apiKey?: string,
    listingsProvider?: (message: string, intent: string) => Promise<ListingFetchResult>
  ) {
    this.orchestrator = new AgentOrchestrator({ apiKey })
    this.listingsProvider = listingsProvider
    console.log('[WhatsAppBotRouter] Initialized. Liela and Sierra are ready.')
  }

  /**
   * Call the centralized Sierra API Factory OpenClaw Gateway when configured.
   */
  private async callOpenClawApiFactory(task: string, context?: string): Promise<string | null> {
    const token =
      process.env.SBR_SECRET_KEY ||
      process.env.OPENCLAW_API_KEY ||
      process.env.OPENCLAW_TOKEN;
    if (!token) return null;

    const baseUrl = (
      process.env.SIERRA_OPENCLAW_API_URL ||
      `${(process.env.SIERRA_API_URL || process.env.SITE_URL || 'https://sierra-estates.net').replace(/\/+$/, '')}/api/agents/openclaw/v1`
    ).replace(/\/+$/, '');

    try {
      const safeContext = (context || '').replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, '[redacted-phone]');
      const safeTask = task.replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, '[redacted-phone]');
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          model: process.env.OPENCLAW_MODEL || 'soul-auto',
          stream: false,
          messages: [
            ...(safeContext ? [{ role: 'system', content: safeContext.slice(0, 12000) }] : []),
            { role: 'user', content: safeTask },
          ],
          temperature: 0.7,
          max_tokens: 450,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = data?.choices?.[0]?.message?.content?.trim();
      return content || null;
    } catch {
      return null;
    }
  }

  /**
   * Run an orchestrator agent task with bounded retry on transient failure.
   * For OpenClaw, prefers the live Sierra API Factory gateway when configured.
   */
  private async runTaskWithRetry(agent: string, task: string, context?: string, maxAttempts: number = 2) {
    if (agent === 'openclaw') {
      const factoryOutput = await this.callOpenClawApiFactory(task, context);
      if (factoryOutput) {
        return { status: 'success' as const, output: factoryOutput };
      }
    }

    let attempt = 0;
    while (attempt < maxAttempts) {
      try {
        attempt++;
        return await this.orchestrator.runAgentTask(agent, task, context);
      } catch (err) {
        console.warn(`[WhatsAppBotRouter] Task attempt ${attempt} for agent ${agent} failed:`, (err as Error).message);
        if (attempt >= maxAttempts) throw err;
        await new Promise((res) => setTimeout(res, 350 * attempt));
      }
    }
    return { status: 'error' as const, output: '' };
  }

  /**
   * Main entry point. Call this for every incoming WhatsApp message.
   * Returns the response text to send back to the client.
   */
  async handle(msg: IncomingMessage): Promise<string> {
    const phone = stripWhatsAppSuffix(msg.from)
    const startedAt = Date.now()

    // Deduplicate incoming webhook re-deliveries
    if (msg.messageId && this.processedMessages.has(msg.messageId)) {
      const cached = this.processedMessages.get(msg.messageId)!
      if (Date.now() - cached.timestamp < 5 * 60 * 1000) {
        console.log(`[WhatsAppBotRouter] Duplicate message ${msg.messageId} skipped; returning cached response.`)
        return cached.response
      }
    }

    try {
      // 1. Record inbound message in shared memory
      await sharedMemory.recordConversationTurn(phone, 'system', 'inbound', msg.body)

      // 2. Get client history
      const history = await sharedMemory.getClientHistory(phone)
      const leadProfile = await sharedMemory.getLeadProfile(phone)
      const isNewClient = history.length === 0

      // 3. Classify intent
      const intent = classifyIntent(msg.body)
      const urgency = determineUrgency(intent, history)
      const route = routeMessage(intent, urgency, isNewClient)

      console.log(`[Router] ${phone} | intent=${intent} | urgency=${urgency} | route=${route.primaryAgent}`)

      // 4. Build context for agents
      const context = this.buildAgentContext(phone, msg, intent, history, leadProfile)

      // Automatic Jira Lead ticket sync for high-intent inquiries
      const qualifiedIntents: MessageIntent[] = ['viewing_request', 'closing', 'owner_offering', 'property_search', 'price_inquiry']
      if (qualifiedIntents.includes(intent) || urgency === 'high' || urgency === 'critical') {
        const profileRecord = leadProfile as Record<string, unknown> | null
        const prefs = profileRecord?.preferences as Record<string, unknown> | undefined
        defaultJiraService.createLeadTicket({
          phone,
          name: typeof profileRecord?.name === 'string' ? profileRecord.name : undefined,
          intent,
          urgency,
          propertyCode: typeof prefs?.propertyCode === 'string' ? prefs.propertyCode : undefined,
          budget: typeof prefs?.budget === 'string' ? prefs.budget : undefined,
          message: msg.body,
          conversationSummary: `Intent: ${intent} | Urgency: ${urgency} | Routing: ${route.primaryAgent}`,
        }).catch((err) => console.warn('[Router] Jira lead sync warning:', err))
      }

      // 5. If human escalation needed, alert team and send holding message
      if (route.primaryAgent === 'human') {
        await this.escalateToHuman(phone, msg, context)
        const response = 'سيتواصل معك أحد مستشارينا في أقرب وقت. نعتذر عن أي إزعاج.'
        if (msg.messageId) {
          this.processedMessages.set(msg.messageId, { response, timestamp: Date.now() })
        }
        return response
      }

      // 6. Run the pipeline through agents
      let response = await this.runAgentPipeline(route, context, msg.body, phone)

      // 6b. Group-reply privacy rule: strip owner/broker phone numbers from public
      //     group replies and route contact details privately to Ahmed.
      if (isGroupMessage(msg)) {
        const privacy = enforceGroupReplyPrivacy(response, {
          from: msg.from,
          groupName: msg.groupName,
        })
        if (privacy.redactedPhones.length > 0 && privacy.privateForwardText) {
          response = privacy.publicReply
          await sharedMemory.write(`group-privacy-forward-${phone}-${Date.now()}`, {
            group: msg.groupName || msg.from,
            redactedPhones: privacy.redactedPhones,
            privateForwardText: privacy.privateForwardText,
            createdAt: new Date().toISOString(),
          }, {
            author: 'whatsapp-bot',
            tags: ['group-privacy', 'private-forward'],
          })
          if (process.env.NODE_ENV !== 'test' && process.env.AHMED_PRIVATE_WHATSAPP) {
            forwardPrivateLeadToAhmed(privacy.privateForwardText).catch((err) =>
              console.warn('[Router] Private Ahmed forward failed:', err)
            )
          }
        }
      }

      // 7. Record outbound response in shared memory
      await sharedMemory.recordConversationTurn(phone, route.primaryAgent, 'outbound', response)

      // Cache processed response to deduplicate incoming retries
      if (msg.messageId) {
        this.processedMessages.set(msg.messageId, { response, timestamp: Date.now() })
        if (this.processedMessages.size > 2000) {
          const oldest = Array.from(this.processedMessages.keys()).slice(0, 200)
          oldest.forEach((k) => this.processedMessages.delete(k))
        }
      }

      const elapsed = Date.now() - startedAt

      // Feed the shared memory so this run counts toward what the fleet knows.
      memoryEngine?.logExecution?.({
        agentId: route.primaryAgent,
        action: `whatsapp:${intent}`,
        timestamp: new Date(),
        success: true,
        skillsUsed: [route.primaryAgent, ...route.supportingAgents],
        context: { phone, urgency, isNewClient, durationMs: elapsed },
      })

      console.log(`[Router] Response delivered in ${elapsed}ms`)

      return response
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[WhatsAppBotRouter] Error handling message:', message)

      // The caller gets a graceful fallback, but the failure must still be
      // recorded — a learning loop fed only successes concludes nothing breaks.
      memoryEngine?.logExecution?.({
        agentId: 'router',
        action: 'whatsapp:handle',
        timestamp: new Date(),
        success: false,
        error: message,
        context: { phone, durationMs: Date.now() - startedAt },
      })

      // Fallback response
      return 'عذراً، حدث خطأ مؤقت. سيتواصل معك فريقنا قريباً.'
    } finally {
      // Serverless can freeze the process the moment the handler returns;
      // give the durable write a chance to land.
      await memoryEngine?.flush?.(1500)
    }
  }

  /**
   * Run multi-agent pipeline based on routing decision
   */
  private async runAgentPipeline(
    route: RouteDecision,
    context: string,
    userMessage: string,
    phone: string
  ): Promise<string> {
    // If the primary agent is Closer (client signaled they're ready to sign/close)
    if (route.primaryAgent === 'closer') {
      return this.runCloserAgent(phone, userMessage)
    }

    // If the primary agent is OpenClaw (handling owners directly)
    if (route.primaryAgent === 'openclaw') {
      const openclawResult = await this.runTaskWithRetry(
        'openclaw',
        `You are talking directly to a property owner. Extract property details (if any), encourage them to provide more info, and generate a warm, professional WhatsApp response in ${replyLanguageName(userMessage)}: "${userMessage}"`,
        context
      )
      return openclawResult.status === 'success' ? openclawResult.output : 'أهلاً بك يا فندم. قسم الملاك هيتواصل مع حضرتك فوراً بخصوص وحدتك.';
    }

    // If supporting agents include openclaw or sierra, run them first
    const needsData = route.supportingAgents.includes('openclaw')
    const needsAnalysis = route.supportingAgents.includes('sierra')

    let enrichedContext = context

    // Ground the pipeline in REAL listings for any property-related intent so
    // OpenClaw/Sierra/Hermes answer from actual inventory instead of improvising.
    const propertyIntents = ['availability_check', 'property_inquiry', 'property_search', 'price_inquiry']
    if (propertyIntents.includes(route.intent)) {
      const provider = this.listingsProvider
        ? this.listingsProvider(userMessage, route.intent)
        : buildListingsDigest(userMessage, route.intent)
      const listings = await provider
      if (listings.ok && listings.digest) {
        enrichedContext += `\n\n${listings.digest}`
        console.log(`[Router] Injected ${listings.count} live listings into context.`)
      }
    }

    if (needsData) {
      const dataResult = await this.runTaskWithRetry(
        'openclaw',
        `Retrieve property data relevant to this client inquiry: ${userMessage}`,
        context
      )
      if (dataResult.status === 'success') {
        enrichedContext += `\n\nOPENCLAW DATA:\n${dataResult.output}`
      }
    }

    if (needsAnalysis) {
      const analysisResult = await this.runTaskWithRetry(
        'sierra',
        `Analyze client message and generate the best 1-3 property recommendations with response strategy: ${userMessage}`,
        enrichedContext
      )
      if (analysisResult.status === 'success') {
        enrichedContext += `\n\nSIERRA ANALYSIS:\n${analysisResult.output}`
      }
    }

    // Hermes always generates the final client-facing response
    const hermesResult = await this.runTaskWithRetry(
      'hermes',
      `Generate a warm, professional WhatsApp response in ${replyLanguageName(userMessage)} to this client message: "${userMessage}"`,
      enrichedContext
    )

    if (hermesResult.status === 'success') {
      return hermesResult.output
    }

    return 'أهلاً! سيتواصل معك أحد مستشارينا في أقرب وقت.'
  }

  /**
   * Handle a "ready to close" message by handing off to the live Stage-9
   * Closer Agent (packages/agents/src/closer-agent-enhanced.ts) instead of
   * letting it fall through to a generic Hermes reply. Looks up whether this
   * phone has an open deal on record; without one there's nothing for the
   * closer to act on, so it escalates to a human rather than guessing terms
   * for a deal that was never opened.
   */
  private async runCloserAgent(phone: string, userMessage: string): Promise<string> {
    try {
      const { getSupabaseAdmin, listRecords } = await import('@sierra-estates/db')

      // `deals` has no leadPhone column — it links to a lead by lead_id — so
      // the phone is resolved to a lead first.
      const leads = await listRecords<{ id: string }>('leads', {
        where: [{ column: 'phone', value: phone }],
        select: 'id',
        limit: 1,
      })

      // The S9 codes live in metadata.orchestrationStage, not `stage`: they
      // are not members of the deals.stage CHECK, so closer-agent-enhanced
      // records them alongside the deal's own stage. `metadata` is JSONB, so
      // this filter goes through the client directly — the record layer
      // snake_cases column names and would corrupt the path.
      const { data: dealRows, error: dealErr } = leads.length
        ? await getSupabaseAdmin()
            .from('deals')
            .select('*')
            .eq('lead_id', leads[0].id)
            .in('metadata->>orchestrationStage', [
              'S9_proposal_ready',
              'S9_proposal_finalized',
              'S9_signing_initiated',
            ])
            .limit(1)
        : { data: [], error: null }

      if (dealErr) throw new Error(dealErr.message)

      if (!dealRows || dealRows.length === 0) {
        // Nothing on record for this phone at closing stage — a human needs
        // to open/verify the deal before any terms are quoted.
        await this.escalateToHuman(
          phone,
          { from: phone, body: userMessage, timestamp: Date.now() },
          `Client signaled readiness to close, no open deal on record. Message: "${userMessage}"`,
          'closing-intent-no-deal'
        )
        return 'ممتاز! سأقوم بتحويلك فوراً لأحد مستشارينا لإتمام إجراءات التعاقد والتوقيع.'
      }

      const dealData = dealRows[0] as Record<string, unknown>
      // The agent-specific fields are in the deal's metadata JSONB; only
      // listing_id and the CRM columns are top-level.
      const meta = (dealData.metadata as Record<string, unknown>) || {}

      const { closerAgent } = await import('@sierra-estates/agents/src/closer-agent-enhanced')

      const context = {
        dealId: dealData.id as string,
        leadPhone: phone,
        propertyCode: (meta.propertyCode as string) || (dealData.listing_id as string) || 'N/A',
        buyerProfile: (meta.buyerProfile as Record<string, unknown>) || {},
        propertyData: (meta.propertyData as Record<string, unknown>) || {},
        previousOffers: (meta.previousOffers as Array<{ amount: number; date: string }>) || [],
        negotiationHistory: (meta.negotiationHistory as string[]) || [],
      }

      const proposal = await closerAgent.generateIntelligentProposal(context)
      return proposal
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      console.error('[Router] Closer agent handoff failed:', errMsg)
      await this.escalateToHuman(
        phone,
        { from: phone, body: userMessage, timestamp: Date.now() },
        `Client signaled readiness to close, closer handoff failed: ${errMsg}. Message: "${userMessage}"`,
        'closing-intent-handoff-error'
      )
      return 'ممتاز! سأقوم بتحويلك فوراً لأحد مستشارينا لإتمام إجراءات التعاقد والتوقيع.'
    }
  }

  /**
   * Build rich context string for agents
   */
  private buildAgentContext(
    phone: string,
    msg: IncomingMessage,
    intent: MessageIntent,
    history: unknown[],
    leadProfile: Record<string, unknown> | null
  ): string {
    const ragDirective = brainRAG.queryBrainRAG(msg.body, { entityId: phone });

    return `
${ragDirective.formattedDirective}

CLIENT CONTEXT:
- Phone: ${phone}
- Message Timestamp: ${new Date(msg.timestamp * 1000).toISOString()}
- Source: ${msg.groupName || 'Direct Message'}
- Detected Intent: ${intent}
- Is New Client: ${history.length === 0}
- Conversation History Length: ${history.length} messages

LEAD PROFILE:
${leadProfile ? JSON.stringify(leadProfile, null, 2) : 'No profile yet - this appears to be a new client'}

RECENT CONVERSATION HISTORY (last 5 messages):
${history.slice(-5).map((h: unknown) => JSON.stringify(h)).join('\n') || 'None'}
    `.trim()
  }

  /**
   * Escalate to human agent - send alert to team WhatsApp group
   */
  private async escalateToHuman(
    phone: string,
    msg: IncomingMessage,
    context: string,
    reason: string = 'complaint-or-critical'
  ): Promise<void> {
    console.warn(`[Router] ESCALATING TO HUMAN: ${phone} | Reason: ${reason}`)

    await sharedMemory.write(`escalation-${phone}-${Date.now()}`, {
      phone,
      message: msg.body,
      context,
      escalatedAt: new Date().toISOString(),
      reason,
    }, {
      author: 'system',
      tags: ['human-escalation', 'urgent', `phone-${phone}`],
    })

    // Create high-priority Jira ticket for human follow-up
    defaultJiraService.createLeadTicket({
      phone,
      intent: 'human_escalation',
      urgency: 'critical',
      message: msg.body,
      conversationSummary: `Escalated to human. Reason: ${reason}\n${context.slice(0, 500)}`,
      tags: ['human-escalation', reason],
    }).catch((err) => console.warn('[Router] Jira escalation ticket creation failed:', err))
  }
}

// Singleton export
export const router = new WhatsAppBotRouter(process.env.GOOGLE_AI_API_KEY)
export default router
