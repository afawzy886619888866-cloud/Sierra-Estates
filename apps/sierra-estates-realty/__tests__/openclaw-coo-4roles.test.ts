import {
  AgentJobsController,
  createInMemoryAgentJobStore,
  isValidProofOfExecution,
} from '@/lib/openclaw/agent-jobs';
import {
  OFFICIAL_BROKER_GROUP_URL,
  SIERRA_PUBLIC_PHONE_DISPLAY,
  SIERRA_PUBLIC_SITE,
  applyDirectOwnerFirewall,
  redactOwnerContactFromText,
  type FirewallListingInput,
} from '@/lib/openclaw/direct-owner-firewall';
import {
  auditInventoryQuality,
  getBrokerMatchMode,
  matchBrokerDemand,
  runCeoWatchdogDigest,
  runSuperBrokerConcierge,
} from '@/lib/openclaw/coo-roles';
import {
  UNIFIED_MEMORY_SCOPES,
  UNIFIED_MEMORY_TABLE,
  UnifiedMemoryAdapter,
  createInMemoryUnifiedMemoryStore,
} from '@/lib/openclaw/unified-memory-adapter';
import {
  DEFAULT_BEDROCK_HEAVY_MODEL,
  DEFAULT_GEMINI_FAST_MODEL,
  DEFAULT_GEMINI_HEAVY_MODEL,
  resolveModelTier,
  routeTieredCompletion,
  selectTieredRoute,
} from '@/lib/llm/bedrock-tier-router';
import {
  OPENCLAW_COO_SKILL_IDS,
  OPENCLAW_COO_SKILL_MANIFESTS,
  getOpenClawSkillManifest,
  runSierraBrokerMatchmakerSkill,
  runSierraCeoAnalystSkill,
  runSierraCodeGuardianSkill,
  runSierraCreativeDispatcherSkill,
  runSierraOpsWatchdogSkill,
  runSierraSuperBrokerSkill,
} from '@/lib/openclaw/skills';
import {
  handleLeilaLine2Message,
  type LeilaClientMemory,
  type LeilaDependencies,
} from '@/lib/server/leila-line2-agent';
import {
  getMemoryPersistenceMode,
  loadExternalContextDigest,
} from '../../../packages/agents/tools/eccMemoryEngine';

describe('OpenClaw COO (4 Roles + 6 Skills + Closed-Loop agent_jobs + Owner Firewall + Bedrock Router) & Leila Unified Memory', () => {
  const OWNER_SECRET_PHONE = '+201099887766';
  const OWNER_SECRET_LOCAL = '01099887766';
  const OWNER_SECRET_NAME = 'Hossam El-Shazly';
  const PARTNER_BROKER_PHONE = '+201223344556';

  const DIRECT_OWNER_LISTING: FirewallListingInput = {
    id: 'unit-owner-1',
    code: 'SE-MV-3F-14M',
    compound: 'Mivida',
    property_type: 'Apartment',
    deal_type: 'sale',
    price: 14_000_000,
    area_sqm: 185,
    bedrooms: 3,
    status: 'available',
    publish_status: 'PUBLISHABLE',
    owner_type: 'owner',
    owner_phone: OWNER_SECRET_PHONE,
    Owner_Phone: OWNER_SECRET_LOCAL,
    owner_name: OWNER_SECRET_NAME,
    images: ['https://media.sierra-estates.net/mv-1.jpg'],
  };

  const PEER_BROKER_LISTING: FirewallListingInput = {
    id: 'unit-broker-1',
    code: 'SE-HP-3F-12M',
    compound: 'Hyde Park',
    property_type: 'Apartment',
    deal_type: 'sale',
    price: 12_000_000,
    area_sqm: 170,
    bedrooms: 3,
    status: 'available',
    publish_status: 'PUBLISHABLE',
    owner_type: 'broker',
    broker_name: 'Nile Prime Brokerage',
    broker_phone: PARTNER_BROKER_PHONE,
    images: ['https://media.sierra-estates.net/hp-1.jpg'],
  };

  describe('1. Strict Direct Owner Firewall (free_growth & referral_10pct modes)', () => {
    it('blocks Owner_Phone and owner name 100% of the time in broker matches across BOTH free_growth and referral_10pct modes', () => {
      for (const mode of ['free_growth', 'referral_10pct'] as const) {
        const res = matchBrokerDemand({
          demand: {
            requestId: `REQ-${mode}`,
            requesterBrokerName: 'Cairo Elite Brokers',
            requesterBrokerPhone: '+201112223334',
            compound: 'Mivida',
            dealType: 'sale',
            budgetMax: 15_000_000,
          },
          inventory: [DIRECT_OWNER_LISTING],
          mode,
        });

        expect(res.groupUrl).toBe(OFFICIAL_BROKER_GROUP_URL);
        expect(res.mode).toBe(mode);
        expect(res.dryRun).toBe(true);
        expect(res.matches).toHaveLength(1);

        const match = res.matches[0];
        expect(match.protectedUnit.isDirectOwner).toBe(true);
        expect(match.protectedUnit.firewallApplied).toBe(true);
        expect(match.protectedUnit.directPeerIntroAllowed).toBe(false);
        expect(match.protectedUnit.peerBrokerContact).toBeUndefined();
        expect(match.protectedUnit.routedContactPhone).toBe(SIERRA_PUBLIC_PHONE_DISPLAY);
        expect(match.protectedUnit.routedContactWebsite).toBe(SIERRA_PUBLIC_SITE);
        expect(match.protectedUnit.ownerPhoneRedacted).toBe(true);

        const serialized = JSON.stringify(match);
        expect(serialized).not.toContain(OWNER_SECRET_PHONE);
        expect(serialized).not.toContain(OWNER_SECRET_LOCAL);
        expect(serialized).not.toContain('1099887766');
        expect(serialized).not.toContain(OWNER_SECRET_NAME);

        expect(match.groupMessageDraft).toContain(SIERRA_PUBLIC_PHONE_DISPLAY);
        expect(match.groupMessageDraft).not.toContain(OWNER_SECRET_LOCAL);
        expect(match.groupMessageDraft).not.toContain(OWNER_SECRET_NAME);

        if (mode === 'referral_10pct') {
          expect(match.referral.enabled).toBe(true);
          expect(match.referral.referralRatePct).toBe(10);
          expect(match.referral.trackingCode).toContain('SE-B2B-REQ-referral_10pct');
        } else {
          expect(match.referral.enabled).toBe(false);
          expect(match.referral.referralRatePct).toBe(0);
        }
      }
    });

    it('defaults BROKER_MATCH_MODE to free_growth and switches cleanly to referral_10pct', () => {
      expect(getBrokerMatchMode({})).toBe('free_growth');
      expect(getBrokerMatchMode({ BROKER_MATCH_MODE: 'referral_10pct' })).toBe('referral_10pct');
      expect(getBrokerMatchMode({ BROKER_MATCH_MODE: 'unknown_mode' })).toBe('free_growth');
    });

    it('allows direct peer-to-peer intro ONLY when BOTH sides are explicitly verified Brokers', () => {
      const brokerToBroker = applyDirectOwnerFirewall(PEER_BROKER_LISTING, {
        audience: 'broker_group',
        requesterParty: 'broker',
      });
      expect(brokerToBroker.isDirectOwner).toBe(false);
      expect(brokerToBroker.directPeerIntroAllowed).toBe(true);
      expect(brokerToBroker.peerBrokerContact?.brokerPhone).toBe(PARTNER_BROKER_PHONE);

      const brokerToClient = applyDirectOwnerFirewall(PEER_BROKER_LISTING, {
        audience: 'public_client',
        requesterParty: 'client',
      });
      expect(brokerToClient.directPeerIntroAllowed).toBe(false);
      expect(brokerToClient.peerBrokerContact).toBeUndefined();
      expect(brokerToClient.routedContactPhone).toBe(SIERRA_PUBLIC_PHONE_DISPLAY);
    });

    it('scrubs spaced and dashed owner phone variants while preserving Sierra public phone', () => {
      const dirty = `Call ${OWNER_SECRET_NAME} on +20 109-988-7766 or 01099887766; office ${SIERRA_PUBLIC_PHONE_DISPLAY}`;
      const clean = redactOwnerContactFromText(dirty, [OWNER_SECRET_PHONE], [OWNER_SECRET_NAME]);
      expect(clean).not.toContain('109-988-7766');
      expect(clean).not.toContain('01099887766');
      expect(clean).not.toContain(OWNER_SECRET_NAME);
      expect(clean).toContain(SIERRA_PUBLIC_PHONE_DISPLAY);
    });
  });

  describe('2. Closed-Loop agent_jobs (2x retry -> escalated + proof_of_execution gate)', () => {
    it('retries up to 2x and escalates to Ahmed on line-2 with exact blocker when attempts exhaust', async () => {
      const store = createInMemoryAgentJobStore();
      const controller = new AgentJobsController(store);
      const job = await controller.enqueue({
        jobType: 'wf1_media_sync',
        arm: 'sierra-ops-watchdog',
        payload: { batch: '2026-12-30' },
        maxAttempts: 2,
      });

      expect(job.status).toBe('pending');
      expect(job.attempts).toBe(0);
      expect(job.max_attempts).toBe(2);

      let escalationsCaptured = 0;
      const result = await controller.runClosedLoop(
        job.id,
        async (running) => {
          throw new Error(`R2 upload timeout on attempt ${running.attempts}`);
        },
        {
          onEscalate: () => {
            escalationsCaptured += 1;
          },
        },
      );

      expect(result.ok).toBe(false);
      expect(result.job.status).toBe('escalated');
      expect(result.job.attempts).toBe(2);
      expect(result.history).toEqual(['running', 'failed_retry', 'running', 'escalated']);
      expect(escalationsCaptured).toBe(1);
      expect(result.escalation?.channel).toBe('line-2');
      expect(result.escalation?.blocker).toContain('R2 upload timeout on attempt 2');
      expect(result.escalation?.summaryText).toContain('Attempts: 2/2 exhausted');
    });

    it('rejects verified_done when proof_of_execution is unverified and succeeds on retry with valid proof', async () => {
      const store = createInMemoryAgentJobStore();
      const controller = new AgentJobsController(store);
      const job = await controller.enqueue({
        jobType: 'r2_photo_verify',
        arm: 'sierra-ops-watchdog',
        maxAttempts: 2,
      });

      expect(isValidProofOfExecution({ verified: false, verifier: 'bot', checkedAt: '', evidenceSummary: '' })).toBe(false);

      const outcome = await controller.runClosedLoop(job.id, async (running) => {
        if (running.attempts === 1) {
          // Attempt 1 returns invalid/unverified proof -> must NOT mark verified_done
          return {
            verified: false,
            verifier: 'watchdog',
            checkedAt: new Date().toISOString(),
            evidenceSummary: 'unverified draft',
          };
        }
        return {
          verified: true,
          verifier: 'watchdog-r2-probe',
          checkedAt: new Date().toISOString(),
          evidenceSummary: 'HTTP 200 verified on 14 photos in R2',
          artifact: 'r2://sierra-media/SE-MV-3F-14M',
        };
      });

      expect(outcome.ok).toBe(true);
      expect(outcome.job.status).toBe('verified_done');
      expect(outcome.job.attempts).toBe(2);
      expect(outcome.history).toEqual(['running', 'failed_retry', 'running', 'verified_done']);
      expect(outcome.job.proof_of_execution?.verified).toBe(true);
      expect(outcome.job.proof_of_execution?.artifact).toBe('r2://sierra-media/SE-MV-3F-14M');
    });
  });

  describe('3. 2-Tier Model Router (AWS Bedrock Ready + Gemini Fallback)', () => {
    it('routes heavy workloads to AWS Bedrock when AWS env vars are present and falls back cleanly to Gemini when unset', () => {
      expect(resolveModelTier('code_review')).toBe('heavy');
      expect(resolveModelTier('vip_closing')).toBe('heavy');
      expect(resolveModelTier('ceo_strategy')).toBe('heavy');
      expect(resolveModelTier('group_filter')).toBe('fast');
      expect(resolveModelTier('watchdog_ping')).toBe('fast');

      // This assertion used to read `provider: 'aws-bedrock'`, `fallbackUsed: false`
      // for an IAM-only environment - and that was the bug, not the contract: the
      // router has no SigV4 path, so with no AWS_BEDROCK_API_KEY the request went to
      // Gemini while the label claimed Bedrock (2026-12-31). The IAM pair no longer
      // counts as readiness, and the decision now says what actually executes.
      const withAws = selectTieredRoute('ceo_strategy', {
        env: {
          AWS_REGION: 'us-east-1',
          AWS_ACCESS_KEY_ID: 'AKIA_TEST_KEY_ID',
          AWS_SECRET_ACCESS_KEY: 'test-secret-access-key',
          AWS_BEDROCK_MODEL_ID: 'anthropic.claude-sonnet-4-20250514-v1:0',
        },
      });
      expect(withAws.tier).toBe('heavy');
      expect(withAws.provider).toBe('gemini');
      expect(withAws.model).toBe(DEFAULT_GEMINI_HEAVY_MODEL);
      expect(withAws.region).toBeNull();
      expect(withAws.fallbackUsed).toBe(true);
      expect(withAws.reason).toContain('AWS_BEDROCK_API_KEY');

      const withoutAws = selectTieredRoute('code_review', { env: {} });
      expect(withoutAws.tier).toBe('heavy');
      expect(withoutAws.provider).toBe('gemini');
      expect(withoutAws.model).toBe(DEFAULT_GEMINI_HEAVY_MODEL);
      expect(withoutAws.fallbackUsed).toBe(true);

      const fastDefault = selectTieredRoute('group_filter', { env: {} });
      expect(fastDefault.tier).toBe('fast');
      expect(fastDefault.provider).toBe('gemini');
      expect(fastDefault.model).toBe(DEFAULT_GEMINI_FAST_MODEL);
      expect(fastDefault.estimatedSavingsPct).toBeGreaterThanOrEqual(70);

      const fastBedrock = selectTieredRoute('heartbeat', {
        env: {
          AWS_REGION: 'eu-central-1',
          AWS_BEDROCK_API_KEY: 'bedrock-test-token',
          AWS_BEDROCK_FAST_MODEL_ID: 'anthropic.claude-3-5-haiku-20241022-v1:0',
        },
      });
      expect(fastBedrock.provider).toBe('aws-bedrock');
      expect(fastBedrock.model).toBe('anthropic.claude-3-5-haiku-20241022-v1:0');
    });

    it('falls back to Gemini completion cleanly via routeTieredCompletion when AWS keys are absent', async () => {
      const mockFetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'Verified Gemini fallback answer' } }],
        }),
      }) as unknown as typeof fetch;

      const res = await routeTieredCompletion(
        { task: 'ceo_strategy', prompt: 'Summarize Q4 conversion.' },
        { env: { GEMINI_API_KEY: 'test-gemini-key' }, fetchImpl: mockFetch },
      );

      expect(res.ok).toBe(true);
      expect(res.decision.provider).toBe('gemini');
      expect(res.decision.fallbackUsed).toBe(true);
      expect(res.content).toBe('Verified Gemini fallback answer');
    });

    it('with AWS_BEDROCK_API_KEY absent: provider is gemini and fallbackUsed is true, exactly', async () => {
      // The proof that the false green is gone. An IAM pair is present and would
      // once have made the router report aws-bedrock; the request must now be
      // reported as what it is - Gemini, with the fallback named.
      const warnings: string[] = [];
      const mockFetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'gemini answer' } }] }),
      }) as unknown as typeof fetch;

      const res = await routeTieredCompletion(
        { task: 'ceo_strategy', prompt: 'Summarize Q4 conversion.' },
        {
          env: {
            AWS_REGION: 'us-east-1',
            AWS_ACCESS_KEY_ID: 'AKIA_TEST_KEY_ID',
            AWS_SECRET_ACCESS_KEY: 'test-secret-access-key',
            GEMINI_API_KEY: 'test-gemini-key',
          } as Record<string, string>,
          fetchImpl: mockFetch,
          log: { warn: (m: string) => warnings.push(m) },
        },
      );

      expect(res.ok).toBe(true);
      expect(res.decision.provider).toBe('gemini');
      expect(res.decision.fallbackUsed).toBe(true);
      expect(res.decision.model).toBe(DEFAULT_GEMINI_HEAVY_MODEL);
      // and the fallback is loud: one structured warning naming the reason
      expect(warnings).toHaveLength(1);
      const telemetry = JSON.parse(warnings[0]);
      expect(telemetry.event).toBe('llm.completion');
      expect(telemetry.provider).toBe('gemini');
      expect(telemetry.fallbackUsed).toBe(true);
      expect(telemetry.fallbackReason).toBe('missing_aws_bedrock_api_key');
      expect(typeof telemetry.latencyMs).toBe('number');
    });
  });

  describe('4. Leila + OpenClaw Unified Memory Contract & ECC Context Digest', () => {
    it('shares public.unified_memory (client_memory, ecc_memory, ceo_briefings) seamlessly between Leila line-2 and OpenClaw Role 2', async () => {
      expect(UNIFIED_MEMORY_TABLE).toBe('unified_memory');
      expect(UNIFIED_MEMORY_SCOPES).toEqual(['client_memory', 'ecc_memory', 'ceo_briefings']);

      const adapter = new UnifiedMemoryAdapter(createInMemoryUnifiedMemoryStore());
      const clientPhone = '+201011112222';

      // Step A: Leila handles Turn 1 on line-2 and writes into unified_memory (client_memory scope)
      const leilaDeps: LeilaDependencies = {
        loadMemory: (phone) => adapter.readClientMemory<LeilaClientMemory>(phone),
        saveMemory: async (mem) => {
          await adapter.writeClientMemory(mem.phone, mem, 'leila-line2');
        },
        searchInventory: async () => [DIRECT_OWNER_LISTING],
        saveClientRequest: async () => ({ ok: true, id: 'req-1' }),
        saveBooking: async () => ({ ok: true, id: 'book-1' }),
        notifyAhmedTelegram: async () => ({ sent: true }),
      };

      const leilaRes = await handleLeilaLine2Message(
        {
          sessionId: 'line-2',
          clientPhone,
          clientName: 'Tarek',
          message: 'عايز شقة للبيع في ميفيدا 3 غرف بحد أقصى 15 مليون',
        },
        leilaDeps,
      );

      expect(leilaRes.handled).toBe(true);
      expect(leilaRes.matchedUnits).toHaveLength(1);
      expect(leilaRes.replyText).not.toContain(OWNER_SECRET_LOCAL);
      expect(leilaRes.replyText).not.toContain(OWNER_SECRET_PHONE);
      expect(leilaRes.replyText).toContain(SIERRA_PUBLIC_PHONE_DISPLAY);

      // Step B: OpenClaw Role 2 (Super-Broker) reads the EXACT SAME client_memory written by Leila
      const conciergeRes = await runSuperBrokerConcierge({
        clientPhone,
        message: 'Can you confirm the unit details?',
        verifiedInventory: [DIRECT_OWNER_LISTING],
        memoryAdapter: adapter,
      });

      expect(conciergeRes.sharedMemorySynced).toBe(true);
      expect(conciergeRes.preferences.compound).toBe('Mivida');
      expect(conciergeRes.preferences.bedrooms).toBe(3);
      expect(conciergeRes.recommendedUnits).toHaveLength(1);
      expect(conciergeRes.replyText).not.toContain(OWNER_SECRET_LOCAL);
      expect(conciergeRes.replyText).not.toContain(OWNER_SECRET_NAME);
      expect(conciergeRes.replyText).toContain(SIERRA_PUBLIC_SITE);

      // Step C: Verify ecc_memory & ceo_briefings scopes also round-trip cleanly
      const eccWrite = await adapter.writeEccMemory('SE-MV-3F-14M', { lastDropPct: 10 }, 'ecc-memory-engine');
      expect(eccWrite.ok).toBe(true);
      expect(eccWrite.table).toBe('unified_memory');
      expect(await adapter.readEccMemory('SE-MV-3F-14M')).toEqual({ lastDropPct: 10 });

      const ceoWrite = await adapter.writeCeoBriefing('2026-12-30', { status: 'green' });
      expect(ceoWrite.ok).toBe(true);
      const briefings = await adapter.listCeoBriefings(5);
      expect(briefings).toHaveLength(1);
    });

    it('supports MEMORY_PERSISTENCE=database and bounded external context digest in eccMemoryEngine', () => {
      expect(getMemoryPersistenceMode({ MEMORY_PERSISTENCE: 'database' })).toBe('database');
      const digest = loadExternalContextDigest({
        env: { MEMORY_PERSISTENCE: 'database' },
        maxChars: 500,
      });
      expect(digest.persistenceMode).toBe('database');
      expect(digest.sourcesChecked).toBeGreaterThanOrEqual(3);
      expect(digest.compactPromptBlock.length).toBeLessThanOrEqual(500);
    });
  });

  describe('5. Role 3 Inventory Auditor & All 6 Modular OpenClaw COO Skills', () => {
    it('flags missing photos, price anomalies, invalid phones, and Pending Verification units', () => {
      const report = auditInventoryQuality([
        DIRECT_OWNER_LISTING,
        {
          id: 'bad-1',
          code: 'SE-BAD-001',
          compound: 'Villette',
          deal_type: 'sale',
          price: 25_000, // Rent band on sale row -> price_anomaly
          owner_phone: '63063441043623', // WhatsApp LID -> invalid_phone
          status: 'pending',
          publish_status: 'Pending Verification',
          images: [], // missing_photos
        },
      ]);

      expect(report.scannedCount).toBe(2);
      expect(report.cleanCount).toBe(1);
      expect(report.flaggedCount).toBe(1);
      expect(report.countsByKind.missing_photos).toBe(1);
      expect(report.countsByKind.price_anomaly).toBe(1);
      expect(report.countsByKind.invalid_phone).toBe(1);
      expect(report.countsByKind.pending_verification).toBe(1);
    });

    it('registers and executes all 6 OpenClaw COO skills cleanly', async () => {
      expect(OPENCLAW_COO_SKILL_IDS).toEqual([
        'sierra-ops-watchdog',
        'sierra-code-guardian',
        'sierra-super-broker',
        'sierra-broker-matchmaker',
        'sierra-creative-dispatcher',
        'sierra-ceo-analyst',
      ]);
      expect(OPENCLAW_COO_SKILL_MANIFESTS).toHaveLength(6);
      expect(getOpenClawSkillManifest('sierra-broker-matchmaker')?.ownerFirewallRequired).toBe(true);

      const memoryAdapter = new UnifiedMemoryAdapter(createInMemoryUnifiedMemoryStore());
      const jobsController = new AgentJobsController(createInMemoryAgentJobStore());

      const watchdog = await runSierraOpsWatchdogSkill({
        dateKey: '2026-12-30',
        subsystems: [
          { name: 'wf1_outreach', healthy: true, detail: 'idle past 20:00 Cairo', checkedAt: new Date().toISOString() },
          { name: 'r2_media', healthy: true, detail: 'OK', checkedAt: new Date().toISOString() },
          { name: 'openwa_station', healthy: true, detail: 'OK', checkedAt: new Date().toISOString() },
          { name: 'agent_jobs', healthy: true, detail: '0 blocked', checkedAt: new Date().toISOString() },
        ],
        jobsController,
        memoryAdapter,
        dryRun: true,
      });
      expect(watchdog.skillId).toBe('sierra-ops-watchdog');
      expect(watchdog.route.tier).toBe('fast');
      expect(watchdog.report.persistedToUnifiedMemory).toBe(true);

      const guardianPass = runSierraCodeGuardianSkill({
        changedFiles: ['apps/sierra-estates-realty/lib/openclaw/coo-roles.ts'],
        forbidFrontendUi: true,
      });
      expect(guardianPass.ok).toBe(true);
      expect(guardianPass.route.tier).toBe('heavy');

      const guardianFail = runSierraCodeGuardianSkill({
        changedFiles: ['.env.local', 'apps/sierra-estates-realty/app/site-styles/quiet-system.css'],
        forbidFrontendUi: true,
      });
      expect(guardianFail.ok).toBe(false);
      expect(guardianFail.violations).toHaveLength(2);

      const superBroker = await runSierraSuperBrokerSkill({
        clientPhone: '+201055556666',
        message: 'Looking for a 3 bedroom apartment in Mivida up to 15M',
        verifiedInventory: [DIRECT_OWNER_LISTING],
        memoryAdapter,
      });
      expect(superBroker.skillId).toBe('sierra-super-broker');
      expect(superBroker.route.tier).toBe('heavy');

      const matchmaker = runSierraBrokerMatchmakerSkill({
        demand: {
          requestId: 'B2B-77',
          requesterBrokerName: 'New Cairo Partners',
          requesterBrokerPhone: '+201099990000',
          compound: 'Mivida',
        },
        inventory: [DIRECT_OWNER_LISTING],
      });
      expect(matchmaker.skillId).toBe('sierra-broker-matchmaker');
      expect(matchmaker.route.tier).toBe('fast');
      expect(matchmaker.result.matches[0].protectedUnit.isDirectOwner).toBe(true);

      const creative = await runSierraCreativeDispatcherSkill({
        unit: DIRECT_OWNER_LISTING,
        assetKind: 'brochure_v3',
        jobsController,
      });
      expect(creative.skillId).toBe('sierra-creative-dispatcher');
      expect(creative.job.status).toBe('pending');
      expect(creative.sanitizedPayload.publicContactPhone).toBe(SIERRA_PUBLIC_PHONE_DISPLAY);
      expect(JSON.stringify(creative.sanitizedPayload)).not.toContain(OWNER_SECRET_LOCAL);

      const analyst = await runSierraCeoAnalystSkill({
        dateKey: '2026-12-30',
        inventoryRows: [DIRECT_OWNER_LISTING],
        memoryAdapter,
      });
      expect(analyst.skillId).toBe('sierra-ceo-analyst');
      expect(analyst.route.tier).toBe('heavy');
      expect(analyst.inventoryAudit.cleanCount).toBe(1);
      expect(analyst.persistedToUnifiedMemory).toBe(true);

      // Also verify runCeoWatchdogDigest picks up the newly enqueued creative job
      const digest2 = await runCeoWatchdogDigest({
        dateKey: '2026-12-30',
        subsystems: [{ name: 'agent_jobs', healthy: true, detail: '1 queued', checkedAt: new Date().toISOString() }],
        jobsController,
        memoryAdapter,
      });
      expect(digest2.jobsSummary.totalChecked).toBe(1);
    });
  });
});
