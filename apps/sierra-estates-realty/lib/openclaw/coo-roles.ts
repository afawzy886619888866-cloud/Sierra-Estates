/**
 * OpenClaw COO — 4 Core Operational Roles for Sierra Estates.
 *
 * Role 1 — CEO Personal Assistant & Ops Watchdog (`line-2` CEO Mode)
 * Role 2 — Super-Broker Client Concierge (`line-2` alongside Leila, shared `unified_memory`)
 * Role 3 — Inventory & Data Quality Auditor (`King Master` + Drive + R2)
 * Role 4 — B2B Broker Matchmaker (Official WhatsApp Group + Strict Direct Owner Firewall)
 *
 * Safety invariants:
 * - Zero live WhatsApp sends in this module (returns structured outbound drafts / dry-run plans).
 * - Owner_Phone NEVER leaks publicly or to brokers (routed exclusively to Ahmed Fawzy `+20 113 389 2192` / `sierra-estates.net`).
 * - Zero invented listings, counts, or prices (R1 / R17).
 */

import { priceProblem } from '../../../../packages/db/lib/price-sanity';
import {
  AgentJobsController,
  type AgentJobRow,
  type CeoEscalationAlert,
  type ProofOfExecution,
} from '@/lib/openclaw/agent-jobs';
import { routeTieredCompletion } from '@/lib/llm/bedrock-tier-router';
import {
  OFFICIAL_BROKER_GROUP_URL,
  SIERRA_PUBLIC_ADVISOR_EN,
  SIERRA_PUBLIC_PHONE_DISPLAY,
  SIERRA_PUBLIC_SITE,
  applyDirectOwnerFirewall,
  collectSensitiveOwnerTokens,
  redactOwnerContactFromText,
  type FirewallListingInput,
  type FirewallProtectedUnit,
} from '@/lib/openclaw/direct-owner-firewall';
import { UnifiedMemoryAdapter } from '@/lib/openclaw/unified-memory-adapter';
import {
  extractLeadPreferences,
  normalizeEgyptClientPhone,
  type LeilaClientMemory,
  type LeilaLeadPreferences,
} from '@/lib/server/leila-line2-agent';

// ─────────────────────────────────────────────────────────────────────────────
// Role 1 — CEO Personal Assistant & Ops Watchdog (`line-2` CEO Mode)
// ─────────────────────────────────────────────────────────────────────────────

export interface SubsystemProbeStatus {
  name: 'wf1_outreach' | 'r2_media' | 'openwa_station' | 'agent_jobs';
  healthy: boolean;
  detail: string;
  checkedAt: string;
}

export interface CeoDigestReport {
  dateKey: string;
  channel: 'line-2';
  mode: 'ceo_mode';
  subsystems: SubsystemProbeStatus[];
  jobsSummary: {
    totalChecked: number;
    verifiedDone: number;
    failedRetry: number;
    escalated: number;
  };
  escalations: CeoEscalationAlert[];
  optimizationNotes: string[];
  digestText: string;
  persistedToUnifiedMemory: boolean;
}

export async function runCeoWatchdogDigest(params: {
  dateKey?: string;
  subsystems: SubsystemProbeStatus[];
  jobsController: AgentJobsController;
  memoryAdapter: UnifiedMemoryAdapter;
  jobExecutors?: Record<string, (job: AgentJobRow) => Promise<ProofOfExecution | null>>;
  dryRun?: boolean;
}): Promise<CeoDigestReport> {
  const dateKey = params.dateKey ?? new Date().toISOString().slice(0, 10);
  const actionable = await params.jobsController.listActionable(50);

  let verifiedDone = 0;
  let failedRetry = 0;
  let escalated = 0;
  const escalations: CeoEscalationAlert[] = [];

  for (const job of actionable) {
    if (job.status === 'escalated') {
      escalated += 1;
      escalations.push({
        channel: 'line-2',
        recipient: 'Ahmed Fawzy (CEO)',
        jobId: job.id,
        jobType: job.job_type,
        arm: job.arm,
        attempts: job.attempts,
        maxAttempts: job.max_attempts,
        blocker: job.error_message || 'escalated_previously',
        escalatedAt: job.updated_at,
        summaryText: `[Escalated] ${job.job_type} (${job.arm}) — ${job.error_message || 'blocker recorded'}`,
      });
      continue;
    }

    const executor = params.jobExecutors?.[job.job_type];
    if (executor && (job.status === 'pending' || job.status === 'failed_retry')) {
      const outcome = await params.jobsController.runClosedLoop(job.id, executor);
      if (outcome.job.status === 'verified_done') verifiedDone += 1;
      else if (outcome.job.status === 'failed_retry') failedRetry += 1;
      else if (outcome.job.status === 'escalated') {
        escalated += 1;
        if (outcome.escalation) escalations.push(outcome.escalation);
      }
    } else if (job.status === 'failed_retry') {
      failedRetry += 1;
    }
  }

  const unhealthy = params.subsystems.filter((s) => !s.healthy);
  const optimizationNotes: string[] = [];
  if (unhealthy.length > 0) {
    optimizationNotes.push(
      `Investigate ${unhealthy.map((s) => `${s.name} (${s.detail})`).join(', ')} before next Cairo business window.`,
    );
  }
  if (escalations.length > 0) {
    optimizationNotes.push(
      `${escalations.length} agent_jobs row(s) exhausted max_attempts and require CEO unblock on line-2.`,
    );
  }
  if (optimizationNotes.length === 0) {
    optimizationNotes.push('All probed subsystems healthy; zero blocked agent_jobs.');
  }

  const digestText = [
    `Sierra Estates — OpenClaw COO Daily Digest (${dateKey} | line-2 CEO Mode)`,
    `Subsystems: ${params.subsystems.map((s) => `${s.name}=${s.healthy ? 'OK' : 'DEGRADED'}`).join(' | ')}`,
    `agent_jobs: checked=${actionable.length}, verified_done=${verifiedDone}, failed_retry=${failedRetry}, escalated=${escalated}`,
    ...optimizationNotes.map((n) => `- ${n}`),
  ].join('\n');

  // Heavy tier (2026-12-31): the CEO digest is the OpenClaw COO path's one heavy
  // call site. The facts above stay deterministic; the model only turns them into
  // a sentence a person reads, and the route it took is recorded with the briefing
  // so a Gemini fallback can never be mistaken for Bedrock again.
  let narrative = '';
  let route = null;
  try {
    const completion = await routeTieredCompletion({
      task: 'ceo_strategy',
      tier: 'heavy',
      systemPrompt:
        'You are the Sierra Estates COO. In at most three sentences, state what needs the CEO\'s attention ' +
        'today. Use only the facts given. Never invent a number, a listing, a price or an owner detail.',
      prompt: digestText,
      maxTokens: 300,
      temperature: 0.2,
    });
    route = completion.decision;
    if (completion.ok) narrative = completion.content.trim();
  } catch {
    // A digest without a narrative is still a digest.
  }

  const writeRes = await params.memoryAdapter.writeCeoBriefing(
    `daily:${dateKey}`,
    {
      dateKey,
      subsystems: params.subsystems,
      ...(narrative ? { narrative } : {}),
      ...(route
        ? { modelProvider: route.provider, modelTier: route.tier, fallbackUsed: route.fallbackUsed }
        : {}),
      jobsSummary: {
        totalChecked: actionable.length,
        verifiedDone,
        failedRetry,
        escalated,
      },
      escalations,
      optimizationNotes,
      digestText,
      dryRun: params.dryRun ?? true,
    },
    'openclaw-ceo-watchdog',
  );

  return {
    dateKey,
    channel: 'line-2',
    mode: 'ceo_mode',
    subsystems: params.subsystems,
    jobsSummary: {
      totalChecked: actionable.length,
      verifiedDone,
      failedRetry,
      escalated,
    },
    escalations,
    optimizationNotes,
    digestText,
    persistedToUnifiedMemory: writeRes.ok,
  };
}

// ── Role 1 Arabic CEO Command Router (`line-2` CEO Mode) ───────────────────

export type ArabicCeoCommandKind =
  | 'daily_report'
  | 'new_units'
  | 'new_clients'
  | 'today_viewings'
  | 'search';

export interface ParsedArabicCeoCommand {
  command: ArabicCeoCommandKind;
  rawText: string;
  keyword?: string;
}

export interface CeoClientLeadSnapshot {
  id?: string;
  clientName?: string;
  compound?: string;
  dealType?: string;
  budgetMax?: number | null;
  createdAt?: string;
}

export interface CeoViewingSnapshot {
  id?: string;
  unitCode?: string;
  compound?: string;
  clientName?: string;
  scheduledAt?: string;
  status?: string;
}

export interface ArabicCeoCommandInput {
  message: string;
  dateKey?: string;
  inventory?: FirewallListingInput[];
  newUnits?: FirewallListingInput[];
  newClients?: CeoClientLeadSnapshot[];
  todayViewings?: CeoViewingSnapshot[];
  subsystems?: SubsystemProbeStatus[];
  memoryAdapter?: UnifiedMemoryAdapter;
}

export interface ArabicCeoCommandResult {
  matched: boolean;
  command: ArabicCeoCommandKind | null;
  keyword?: string;
  channel: 'line-2';
  mode: 'ceo_mode';
  itemCount: number;
  replyText: string;
  persistedToUnifiedMemory: boolean;
}

/**
 * Parse the 5 canonical Arabic CEO commands on `line-2`:
 *   - `تقرير نهاري`
 *   - `وحدات جديدة`
 *   - `عملاء جدد`
 *   - `معاينات اليوم`
 *   - `بحث <keyword>`
 */
export function parseArabicCeoCommand(rawMessage: string): ParsedArabicCeoCommand | null {
  const trimmed = String(rawMessage ?? '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return null;

  if (/^تقرير\s+نهار[يی]$/.test(trimmed) || /^التقرير\s+النهار[يی]$/.test(trimmed)) {
    return { command: 'daily_report', rawText: trimmed };
  }
  if (/^وحدات\s+جديد[ةه]$/.test(trimmed)) {
    return { command: 'new_units', rawText: trimmed };
  }
  if (/^عملاء\s+جدد$/.test(trimmed)) {
    return { command: 'new_clients', rawText: trimmed };
  }
  if (/^معاينات\s+اليوم$/.test(trimmed)) {
    return { command: 'today_viewings', rawText: trimmed };
  }

  const searchMatch = trimmed.match(/^بحث\s+(.+)$/);
  if (searchMatch && searchMatch[1].trim().length > 0) {
    return {
      command: 'search',
      rawText: trimmed,
      keyword: searchMatch[1].trim(),
    };
  }

  return null;
}

/**
 * Execute one of the 5 Arabic CEO commands in OpenClaw Role 1 (`line-2` CEO Mode).
 * Strictly zero fabricated numbers (R1/R17): reports exact counts from supplied data.
 */
export async function handleArabicCeoCommand(
  input: ArabicCeoCommandInput,
): Promise<ArabicCeoCommandResult> {
  const parsed = parseArabicCeoCommand(input.message);
  if (!parsed) {
    return {
      matched: false,
      command: null,
      channel: 'line-2',
      mode: 'ceo_mode',
      itemCount: 0,
      replyText:
        'الأوامر المتاحة في وضع الإدارة: تقرير نهاري | وحدات جديدة | عملاء جدد | معاينات اليوم | بحث <كلمة>.',
      persistedToUnifiedMemory: false,
    };
  }

  const dateKey = input.dateKey ?? new Date().toISOString().slice(0, 10);
  const inventory = input.inventory ?? [];
  const newUnits = input.newUnits ?? [];
  const newClients = input.newClients ?? [];
  const todayViewings = input.todayViewings ?? [];
  const subsystems = input.subsystems ?? [];

  let replyText = '';
  let itemCount = 0;
  let persisted = false;

  if (parsed.command === 'daily_report') {
    const audit = auditInventoryQuality(inventory);
    itemCount = inventory.length + newUnits.length + newClients.length + todayViewings.length;
    const subsystemLine =
      subsystems.length > 0
        ? `حالة الأنظمة: ${subsystems.map((s) => `${s.name}=${s.healthy ? 'سليم' : 'متأثر'}`).join(' | ')}`
        : 'حالة الأنظمة: غير متاح';
    replyText = [
      `📊 التقرير النهاري — Sierra Estates (${dateKey})`,
      `• إجمالي المخزون المفحوص: ${audit.scannedCount} (سليم: ${audit.cleanCount} | يحتاج مراجعة: ${audit.flaggedCount})`,
      `• وحدات جديدة اليوم: ${newUnits.length}`,
      `• عملاء جدد اليوم: ${newClients.length}`,
      `• معاينات اليوم: ${todayViewings.length}`,
      `• جودة البيانات: بدون صور=${audit.countsByKind.missing_photos} | شذوذ سعر=${audit.countsByKind.price_anomaly} | رقم غير صالح=${audit.countsByKind.invalid_phone} | قيد التحقق=${audit.countsByKind.pending_verification}`,
      subsystemLine,
    ].join('\n');

    if (input.memoryAdapter) {
      const writeRes = await input.memoryAdapter.writeCeoBriefing(
        `daytime:${dateKey}`,
        {
          command: 'daily_report',
          dateKey,
          scannedCount: audit.scannedCount,
          newUnitsCount: newUnits.length,
          newClientsCount: newClients.length,
          todayViewingsCount: todayViewings.length,
          replyText,
        },
        'openclaw-ceo-command',
      );
      persisted = writeRes.ok;
    }
  } else if (parsed.command === 'new_units') {
    itemCount = newUnits.length;
    if (newUnits.length === 0) {
      replyText = `🏡 وحدات جديدة (${dateKey}): لا توجد وحدات جديدة مسجّلة حتى الآن (0).`;
    } else {
      const lines = newUnits.slice(0, 10).map((u, idx) => {
        const safe = applyDirectOwnerFirewall(u, { audience: 'public_client', requesterParty: 'client' });
        const priceLabel = safe.price > 0 ? `${safe.price.toLocaleString('en-US')} جنيه` : 'السعر عند الطلب';
        return `${idx + 1}) ${safe.code} — ${safe.compound || 'غير محدد'} (${safe.dealType === 'rent' ? 'إيجار' : 'بيع'}) — ${priceLabel}`;
      });
      replyText = [`🏡 وحدات جديدة (${newUnits.length}):`, ...lines].join('\n');
    }
  } else if (parsed.command === 'new_clients') {
    itemCount = newClients.length;
    if (newClients.length === 0) {
      replyText = `👥 عملاء جدد (${dateKey}): لا يوجد عملاء جدد مسجّلين حتى الآن (0).`;
    } else {
      const lines = newClients.slice(0, 10).map((c, idx) => {
        const budgetText = c.budgetMax ? `${c.budgetMax.toLocaleString('en-US')} جنيه` : 'غير محدد';
        return `${idx + 1}) ${c.clientName || 'عميل جديد'} — ${c.compound || 'غير محدد'} (${c.dealType || 'غير محدد'}) — ميزانية: ${budgetText}`;
      });
      replyText = [`👥 عملاء جدد (${newClients.length}):`, ...lines].join('\n');
    }
  } else if (parsed.command === 'today_viewings') {
    itemCount = todayViewings.length;
    if (todayViewings.length === 0) {
      replyText = `📅 معاينات اليوم (${dateKey}): لا توجد معاينات مجدولة اليوم (0).`;
    } else {
      const lines = todayViewings.slice(0, 10).map(
        (v, idx) =>
          `${idx + 1}) كود ${v.unitCode || 'غير محدد'} — ${v.compound || 'غير محدد'} | العميل: ${v.clientName || 'غير محدد'} | الموعد: ${v.scheduledAt || 'غير محدد'}`,
      );
      replyText = [`📅 معاينات اليوم (${todayViewings.length}):`, ...lines].join('\n');
    }
  } else if (parsed.command === 'search') {
    const kw = (parsed.keyword ?? '').toLowerCase();
    const pool = [...inventory, ...newUnits];
    const seen = new Set<string>();
    const matches = pool.filter((u) => {
      const code = String(u.code ?? u.unit_code ?? u.id ?? '');
      if (code && seen.has(code)) return false;
      const haystack = [
        code,
        u.compound,
        u.location,
        u.property_type,
        u.propertyType,
        u.deal_type,
        u.dealType,
        typeof u.notes === 'string' ? u.notes : '',
        typeof u.description === 'string' ? u.description : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const hit = haystack.includes(kw);
      if (hit && code) seen.add(code);
      return hit;
    });

    itemCount = matches.length;
    if (matches.length === 0) {
      replyText = `🔎 نتائج البحث عن "${parsed.keyword}": لا توجد وحدات مطابقة (0).`;
    } else {
      const sensitivePhones: string[] = [];
      const sensitiveNames: string[] = [];
      const lines = matches.slice(0, 10).map((u, idx) => {
        const tokens = collectSensitiveOwnerTokens(u);
        sensitivePhones.push(...tokens.phones);
        sensitiveNames.push(...tokens.names);
        const safe = applyDirectOwnerFirewall(u, { audience: 'public_client', requesterParty: 'client' });
        const priceLabel = safe.price > 0 ? `${safe.price.toLocaleString('en-US')} جنيه` : 'السعر عند الطلب';
        return `${idx + 1}) ${safe.code} — ${safe.compound || 'غير محدد'} (${safe.dealType === 'rent' ? 'إيجار' : 'بيع'}) — ${priceLabel}`;
      });
      replyText = redactOwnerContactFromText(
        [`🔎 نتائج البحث عن "${parsed.keyword}" (${matches.length}):`, ...lines].join('\n'),
        sensitivePhones,
        sensitiveNames,
      );
    }
  }

  return {
    matched: true,
    command: parsed.command,
    ...(parsed.keyword ? { keyword: parsed.keyword } : {}),
    channel: 'line-2',
    mode: 'ceo_mode',
    itemCount,
    replyText,
    persistedToUnifiedMemory: persisted,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Role 2 — Super-Broker Client Concierge (`line-2` alongside Leila)
// ─────────────────────────────────────────────────────────────────────────────

export interface SuperBrokerConciergeInput {
  clientPhone: string;
  clientName?: string;
  message: string;
  verifiedInventory: FirewallListingInput[];
  memoryAdapter: UnifiedMemoryAdapter;
}

export interface SuperBrokerConciergeOutput {
  clientPhone: string;
  sharedMemorySynced: boolean;
  preferences: LeilaLeadPreferences;
  recommendedUnits: FirewallProtectedUnit[];
  replyText: string;
  publicContactPhone: string;
  publicContactWebsite: string;
}

export async function runSuperBrokerConcierge(
  input: SuperBrokerConciergeInput,
): Promise<SuperBrokerConciergeOutput> {
  const nowIso = new Date().toISOString();
  const normalizedPhone = normalizeEgyptClientPhone(input.clientPhone) || input.clientPhone;

  const existing = await input.memoryAdapter.readClientMemory<LeilaClientMemory>(normalizedPhone);
  const preferences = extractLeadPreferences(input.message, {
    ...(existing?.preferences ?? {}),
    ...(input.clientName ? { clientName: input.clientName } : {}),
  });

  const sensitivePhones: string[] = [];
  const sensitiveNames: string[] = [];

  const filteredRaw = input.verifiedInventory.filter((u) => {
    const status = String(u.status ?? 'available').toLowerCase();
    if (status !== 'available') return false;
    if (preferences.compound) {
      const compound = String(u.compound ?? u.location ?? '').toLowerCase();
      if (!compound.includes(preferences.compound.toLowerCase())) return false;
    }
    if (preferences.dealType) {
      const deal = String(u.deal_type ?? u.dealType ?? u.mode ?? 'sale').toLowerCase();
      const isRent = deal.includes('rent');
      if (preferences.dealType === 'rent' && !isRent) return false;
      if (preferences.dealType === 'sale' && isRent) return false;
    }
    if (preferences.budgetMax && Number(u.price ?? 0) > Math.round(preferences.budgetMax * 1.15)) {
      return false;
    }
    if (preferences.bedrooms && u.bedrooms != null && Number(u.bedrooms) < preferences.bedrooms) {
      return false;
    }
    return true;
  });

  for (const unit of filteredRaw) {
    const tokens = collectSensitiveOwnerTokens(unit);
    sensitivePhones.push(...tokens.phones);
    sensitiveNames.push(...tokens.names);
  }

  const recommendedUnits = filteredRaw
    .slice(0, 3)
    .map((u) => applyDirectOwnerFirewall(u, { audience: 'public_client', requesterParty: 'client' }));

  const rawReply =
    recommendedUnits.length > 0
      ? [
          `Verified Sierra Estates options matching your criteria:`,
          ...recommendedUnits.map(
            (u, i) =>
              `${i + 1}) ${u.code} — ${u.compound} (${u.propertyType}, ${u.dealType}) — ${u.price > 0 ? `${u.price.toLocaleString('en-US')} EGP` : 'Price on request'}`,
          ),
          `To schedule a viewing or negotiate, contact ${SIERRA_PUBLIC_ADVISOR_EN}: ${SIERRA_PUBLIC_PHONE_DISPLAY} | ${SIERRA_PUBLIC_SITE}`,
        ].join('\n')
      : `We received your request and saved your preferences. For direct assistance or viewing coordination, reach ${SIERRA_PUBLIC_ADVISOR_EN} at ${SIERRA_PUBLIC_PHONE_DISPLAY} (${SIERRA_PUBLIC_SITE}).`;

  const replyText = redactOwnerContactFromText(rawReply, sensitivePhones, sensitiveNames);

  const updatedMemory: LeilaClientMemory = {
    phone: normalizedPhone,
    preferences,
    turns: [
      ...(existing?.turns ?? []).slice(-18),
      { role: 'client', text: input.message, at: nowIso },
      { role: 'openclaw', text: replyText, at: nowIso },
    ],
    lastCitedUnitCodes:
      recommendedUnits.length > 0
        ? recommendedUnits.map((u) => u.code)
        : existing?.lastCitedUnitCodes ?? [],
    stage: recommendedUnits.length > 0 ? 'matching' : existing?.stage ?? 'qualifying',
    updatedAt: nowIso,
  };

  const writeRes = await input.memoryAdapter.writeClientMemory(
    normalizedPhone,
    updatedMemory,
    'openclaw-super-broker',
  );

  return {
    clientPhone: normalizedPhone,
    sharedMemorySynced: writeRes.ok,
    preferences,
    recommendedUnits,
    replyText,
    publicContactPhone: SIERRA_PUBLIC_PHONE_DISPLAY,
    publicContactWebsite: SIERRA_PUBLIC_SITE,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Role 3 — Inventory & Data Quality Auditor (`King Master` + Drive + R2)
// ─────────────────────────────────────────────────────────────────────────────

export type QualityIssueKind =
  | 'missing_photos'
  | 'price_anomaly'
  | 'invalid_phone'
  | 'pending_verification';

export interface InventoryAuditIssue {
  unitCode: string;
  compound: string;
  kind: QualityIssueKind;
  severity: 'high' | 'medium';
  reason: string;
}

export interface InventoryAuditReport {
  scannedCount: number;
  cleanCount: number;
  flaggedCount: number;
  countsByKind: Record<QualityIssueKind, number>;
  issues: InventoryAuditIssue[];
  auditedAt: string;
}

const CANONICAL_EGYPT_MOBILE_RE = /^201[0125]\d{8}$/;

function isCanonicalEgyptianPhone(raw: unknown): boolean {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return false;
  if (digits.length === 11 && /^01[0125]\d{8}$/.test(digits)) return true;
  return CANONICAL_EGYPT_MOBILE_RE.test(digits);
}

export function auditInventoryQuality(rows: FirewallListingInput[]): InventoryAuditReport {
  const issues: InventoryAuditIssue[] = [];
  const flaggedCodes = new Set<string>();
  const countsByKind: Record<QualityIssueKind, number> = {
    missing_photos: 0,
    price_anomaly: 0,
    invalid_phone: 0,
    pending_verification: 0,
  };

  for (const row of rows) {
    const unitCode = String(row.code ?? row.unit_code ?? row.id ?? 'UNKNOWN');
    const compound = String(row.compound ?? row.location ?? 'Unknown');
    const rawData = row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {};

    // 1. Missing photos across King Master / Drive / R2
    const images = Array.isArray(row.images) ? row.images.filter(Boolean) : [];
    const photos = Array.isArray(row.photos) ? row.photos.filter(Boolean) : [];
    const driveStatus = String(rawData.drive_media_status ?? '').toUpperCase();
    const r2Key = typeof rawData.r2_media_key === 'string' ? rawData.r2_media_key : '';
    const hasMedia = images.length > 0 || photos.length > 0 || driveStatus === 'VERIFIED_PHOTOS' || r2Key.length > 0;
    if (!hasMedia) {
      countsByKind.missing_photos += 1;
      flaggedCodes.add(unitCode);
      issues.push({
        unitCode,
        compound,
        kind: 'missing_photos',
        severity: 'medium',
        reason: 'No verified Drive/R2/listing images attached.',
      });
    }

    // 2. Price anomalies (canonical R32 rules from @sierra-estates/db)
    const pProblem = priceProblem({
      mode: row.mode ?? row.deal_type ?? row.dealType ?? 'sale',
      price: row.price,
    });
    if (pProblem) {
      countsByKind.price_anomaly += 1;
      flaggedCodes.add(unitCode);
      issues.push({
        unitCode,
        compound,
        kind: 'price_anomaly',
        severity: 'high',
        reason: `${pProblem.code}: ${pProblem.message}`,
      });
    }

    // 3. Invalid phone (catches LIDs, 0-eaten numbers, text junk — never echoes raw phone!)
    const rawPhone = row.owner_phone ?? row.Owner_Phone ?? row.ownerPhone ?? row.broker_phone ?? row.mobile;
    if (!isCanonicalEgyptianPhone(rawPhone)) {
      countsByKind.invalid_phone += 1;
      flaggedCodes.add(unitCode);
      issues.push({
        unitCode,
        compound,
        kind: 'invalid_phone',
        severity: 'high',
        reason: 'Contact phone is missing or not a canonical Egyptian mobile (201[0125]xxxxxxxx).',
      });
    }

    // 4. Pending Verification units
    const publishStatus = String(row.publish_status ?? row.publishStatus ?? '').toLowerCase();
    const outreachStatus = String(rawData.outreach_status ?? '').toLowerCase();
    const status = String(row.status ?? '').toLowerCase();
    if (
      publishStatus.includes('pending') ||
      publishStatus.includes('review') ||
      outreachStatus.includes('pending') ||
      status.includes('pending')
    ) {
      countsByKind.pending_verification += 1;
      flaggedCodes.add(unitCode);
      issues.push({
        unitCode,
        compound,
        kind: 'pending_verification',
        severity: 'medium',
        reason: `Unit awaits verification (status=${status || 'n/a'}, publish_status=${publishStatus || 'n/a'}).`,
      });
    }
  }

  return {
    scannedCount: rows.length,
    cleanCount: Math.max(0, rows.length - flaggedCodes.size),
    flaggedCount: flaggedCodes.size,
    countsByKind,
    issues,
    auditedAt: new Date().toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Role 4 — B2B Broker Matchmaker (Official WhatsApp Group + Owner Firewall)
// ─────────────────────────────────────────────────────────────────────────────

export type BrokerMatchMode = 'free_growth' | 'referral_10pct';

export function getBrokerMatchMode(
  env: Record<string, string | undefined> = process.env,
): BrokerMatchMode {
  const raw = String(env.BROKER_MATCH_MODE || '').trim().toLowerCase();
  if (raw === 'referral_10pct') return 'referral_10pct';
  return 'free_growth';
}

export interface BrokerDemandRequest {
  requestId: string;
  requesterBrokerName: string;
  requesterBrokerPhone: string;
  compound?: string;
  dealType?: 'rent' | 'sale';
  budgetMax?: number;
  bedrooms?: number;
  groupUrl?: string;
}

export interface BrokerMatchReferralRecord {
  enabled: boolean;
  mode: BrokerMatchMode;
  referralRatePct: number;
  trackingCode: string;
}

export interface BrokerMatchItem {
  protectedUnit: FirewallProtectedUnit;
  referral: BrokerMatchReferralRecord;
  groupMessageDraft: string;
}

export interface BrokerMatchResult {
  requestId: string;
  groupUrl: string;
  mode: BrokerMatchMode;
  dryRun: true;
  matches: BrokerMatchItem[];
}

export function matchBrokerDemand(params: {
  demand: BrokerDemandRequest;
  inventory: FirewallListingInput[];
  mode?: BrokerMatchMode;
}): BrokerMatchResult {
  const mode = params.mode ?? getBrokerMatchMode();
  const groupUrl = params.demand.groupUrl || OFFICIAL_BROKER_GROUP_URL;

  const candidates = params.inventory.filter((unit) => {
    const status = String(unit.status ?? 'available').toLowerCase();
    if (status !== 'available') return false;
    if (params.demand.compound) {
      const c = String(unit.compound ?? unit.location ?? '').toLowerCase();
      if (!c.includes(params.demand.compound.toLowerCase())) return false;
    }
    if (params.demand.dealType) {
      const d = String(unit.deal_type ?? unit.dealType ?? unit.mode ?? 'sale').toLowerCase();
      const isRent = d.includes('rent');
      if (params.demand.dealType === 'rent' && !isRent) return false;
      if (params.demand.dealType === 'sale' && isRent) return false;
    }
    if (params.demand.budgetMax && Number(unit.price ?? 0) > Math.round(params.demand.budgetMax * 1.15)) {
      return false;
    }
    if (params.demand.bedrooms && unit.bedrooms != null && Number(unit.bedrooms) < params.demand.bedrooms) {
      return false;
    }
    return true;
  });

  const matches: BrokerMatchItem[] = candidates.slice(0, 5).map((rawUnit) => {
    const sensitive = collectSensitiveOwnerTokens(rawUnit);
    const protectedUnit = applyDirectOwnerFirewall(rawUnit, {
      audience: 'broker_group',
      requesterParty: 'broker',
    });

    const referral: BrokerMatchReferralRecord = {
      enabled: mode === 'referral_10pct',
      mode,
      referralRatePct: mode === 'referral_10pct' ? 10 : 0,
      trackingCode: `SE-B2B-${params.demand.requestId}-${protectedUnit.code}`,
    };

    const contactLine = protectedUnit.directPeerIntroAllowed && protectedUnit.peerBrokerContact
      ? `Peer Broker Intro Approved: ${protectedUnit.peerBrokerContact.brokerName} (${protectedUnit.peerBrokerContact.brokerPhone})`
      : `Exclusive Direct-Owner Coordination via ${SIERRA_PUBLIC_ADVISOR_EN}: ${SIERRA_PUBLIC_PHONE_DISPLAY} (${SIERRA_PUBLIC_SITE})`;

    const referralLine =
      mode === 'referral_10pct'
        ? `Referral Tracking: 10% co-broke referral (${referral.trackingCode})`
        : `Mode: Free Growth Network (0% intro fee)`;

    const rawDraft = [
      `[Sierra Estates B2B Match | ${protectedUnit.code}]`,
      `Compound: ${protectedUnit.compound} | ${protectedUnit.propertyType} (${protectedUnit.dealType})`,
      `Price: ${protectedUnit.price > 0 ? `${protectedUnit.price.toLocaleString('en-US')} EGP` : 'On request'}`,
      contactLine,
      referralLine,
    ].join('\n');

    // Defense-in-depth scrub: even if a raw field leaked owner info into compound/type, wipe it
    const groupMessageDraft = protectedUnit.isDirectOwner
      ? redactOwnerContactFromText(rawDraft, sensitive.phones, sensitive.names)
      : rawDraft;

    return {
      protectedUnit,
      referral,
      groupMessageDraft,
    };
  });

  return {
    requestId: params.demand.requestId,
    groupUrl,
    mode,
    dryRun: true,
    matches,
  };
}
