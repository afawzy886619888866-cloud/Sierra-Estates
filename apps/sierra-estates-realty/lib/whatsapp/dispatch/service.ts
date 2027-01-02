/**
 * The dispatcher: preview first, send only on confirm.
 *
 * WHY two steps (owner instruction 2026-12-31): a send to a client cannot be
 * undone, and a batch send cannot be undone at scale. So a preview builds the
 * whole job — recipients, exact text, line, duration, expiry — and sends
 * nothing. Confirm is the only function that sends, it takes a jobId, and it
 * refuses a job that is unknown, expired, already used or stopped. There is no
 * code path from a request body straight to the gateway.
 */

import {
  DEFAULT_DISPATCH_DAILY_CAP,
  resolveDailyCap,
  resolveDispatchLine,
} from '@/lib/whatsapp/dispatch/line-guard';
import {
  alreadySentToday,
  normalizePhone,
  sentCountOn,
  type DispatchJobStore,
} from '@/lib/whatsapp/dispatch/job-store';
import { assertNoOwnerLeak, buildUnitCard, sanitizeOutboundMessage } from '@/lib/whatsapp/dispatch/privacy-firewall';
import { verifiedPhotoUrls } from '@/lib/whatsapp/dispatch/photo-gate';
import type {
  DispatchCampaignStatus,
  DispatchJob,
  DispatchOutcome,
  DispatchPreview,
  DispatchRecipient,
  DispatchSender,
  DispatchUnit,
} from '@/lib/whatsapp/dispatch/types';

export const DISPATCH_JOB_TTL_ENV = 'DISPATCH_JOB_TTL_SECONDS';
export const DEFAULT_DISPATCH_JOB_TTL_SEC = 900;
export const DISPATCH_PACING_MIN_ENV = 'DISPATCH_SEND_DELAY_MIN_SEC';
export const DISPATCH_PACING_MAX_ENV = 'DISPATCH_SEND_DELAY_MAX_SEC';
export const DEFAULT_PACING_MIN_SEC = 20;
export const DEFAULT_PACING_MAX_SEC = 45;

export class DispatchJobError extends Error {
  constructor(
    readonly code:
      | 'unknown_job'
      | 'expired_preview'
      | 'expired_job'
      | 'already_confirmed'
      | 'stopped_job'
      | 'nothing_to_send'
      | 'invalid_request',
    message: string,
  ) {
    super(message);
    this.name = 'DispatchJobError';
  }
}

export interface CampaignFilter {
  /** 'YYYY-MM' — only units whose listing month matches. */
  month?: string | null;
  /** CRM status, e.g. available / published / reserved. */
  status?: string | null;
  source: 'crm' | 'sheet';
  /** A1 range when the batch comes from a Google Sheet. */
  sheetRange?: string | null;
  spreadsheetId?: string | null;
}

export interface CampaignRow {
  unit: DispatchUnit;
  recipients: DispatchRecipient[];
}

export interface DispatcherDeps {
  env?: Record<string, string | undefined>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** Injected so tests can prove preview sends nothing. */
  send?: DispatchSender;
  store: DispatchJobStore;
  loadUnit?: (unitCode: string) => Promise<DispatchUnit | null>;
  loadCampaign?: (filter: CampaignFilter) => Promise<CampaignRow[]>;
  countReplies?: (jobId: string) => Promise<number>;
  random?: () => number;
  newJobId?: () => string;
}

function pacingBounds(env: Record<string, string | undefined>): { min: number; max: number } {
  const min = Number.parseInt(String(env[DISPATCH_PACING_MIN_ENV] ?? ''), 10);
  const max = Number.parseInt(String(env[DISPATCH_PACING_MAX_ENV] ?? ''), 10);
  const lo = Number.isFinite(min) && min >= 0 ? min : DEFAULT_PACING_MIN_SEC;
  const hi = Number.isFinite(max) && max >= lo ? max : Math.max(lo, DEFAULT_PACING_MAX_SEC);
  return { min: lo, max: hi };
}

function jobTtlSeconds(env: Record<string, string | undefined>): number {
  const raw = Number.parseInt(String(env[DISPATCH_JOB_TTL_ENV] ?? ''), 10);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_DISPATCH_JOB_TTL_SEC;
  return raw;
}

/** Filter CRM/Sheet rows by month and status before any message is built. */
export function filterCampaignRows(
  rows: readonly CampaignRow[],
  filter: Pick<CampaignFilter, 'month' | 'status'>,
): CampaignRow[] {
  const month = String(filter.month ?? '').trim();
  const status = String(filter.status ?? '').trim().toLowerCase();
  return rows.filter((row) => {
    if (month) {
      const rowMonth = String((row.unit as Record<string, unknown>).month ?? (row.unit as Record<string, unknown>).listing_month ?? '').trim();
      if (!rowMonth.startsWith(month)) return false;
    }
    if (status) {
      const rowStatus = String(row.unit.status ?? '').trim().toLowerCase();
      if (rowStatus !== status) return false;
    }
    return true;
  });
}

export class WhatsappDispatcher {
  private readonly env: Record<string, string | undefined>;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly newJobId: () => string;

  constructor(private readonly deps: DispatcherDeps) {
    this.env = deps.env ?? process.env;
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.random = deps.random ?? Math.random;
    this.newJobId = deps.newJobId ?? (() => `disp_${globalThis.crypto?.randomUUID?.() ?? Date.now()}`);
  }

  /** Intent 1 — one unit, by 2027 code, to a named or numbered client. */
  async previewSingleUnit(params: {
    unitCode: string;
    client: DispatchRecipient;
    line?: string | null;
    requestedBy: string;
  }): Promise<DispatchPreview> {
    const unitCode = String(params.unitCode ?? '').trim();
    if (!unitCode) throw new DispatchJobError('invalid_request', 'unitCode is required');
    if (!this.deps.loadUnit) throw new DispatchJobError('invalid_request', 'no unit source configured');

    const unit = await this.deps.loadUnit(unitCode);
    if (!unit) throw new DispatchJobError('invalid_request', `unit ${unitCode} not found`);

    return this.buildPreview({
      kind: 'single_unit',
      rows: [{ unit: { ...unit, unitCode: unit.unitCode || unitCode }, recipients: [params.client] }],
      line: params.line,
      requestedBy: params.requestedBy,
    });
  }

  /** Intent 2 — a CRM or Sheet batch filtered by month and status, queued as one campaign. */
  async previewCampaign(params: {
    filter: CampaignFilter;
    line?: string | null;
    requestedBy: string;
    /**
     * One number per selected unit, paired in row order. Needed for a CRM batch:
     * public.listings carries no client column, so the units alone name nobody.
     */
    clientPhones?: string[];
  }): Promise<DispatchPreview> {
    if (!this.deps.loadCampaign) throw new DispatchJobError('invalid_request', 'no campaign source configured');
    const rows = filterCampaignRows(await this.deps.loadCampaign(params.filter), params.filter);
    if (rows.length === 0) {
      throw new DispatchJobError('nothing_to_send', 'no units matched the month and status filter');
    }

    const phones = (params.clientPhones ?? []).map((phone) => String(phone ?? '').trim()).filter(Boolean);
    if (phones.length > 0) {
      if (phones.length !== rows.length) {
        throw new DispatchJobError(
          'invalid_request',
          `clientPhones has ${phones.length} number(s) for ${rows.length} unit(s). They are paired in row order, so the counts must match — nothing was queued.`,
        );
      }
      rows.forEach((row, index) => {
        row.recipients = [{ phone: phones[index] }];
      });
    } else if (rows.every((row) => row.recipients.length === 0)) {
      throw new DispatchJobError(
        'invalid_request',
        'The selected units carry no client phone — public.listings has no client column. Pass clientPhones (one per unit, paired in row order) or use a Sheet range whose header includes client_phone. Nothing was queued.',
      );
    }
    return this.buildPreview({
      kind: 'campaign',
      rows,
      line: params.line,
      requestedBy: params.requestedBy,
    });
  }

  private buildPreview(params: {
    kind: DispatchJob['kind'];
    rows: CampaignRow[];
    line?: string | null;
    requestedBy: string;
  }): DispatchPreview {
    const line = resolveDispatchLine(params.line, this.env);
    const now = this.now();
    const jobId = this.newJobId();
    const dayIso = now.toISOString().slice(0, 10);
    const existingJobs = this.deps.store.all();

    const messages: DispatchJob['messages'] = [];
    const skipped: DispatchJob['skipped'] = [];
    const seen = new Set<string>();
    let photoCount = 0;

    for (const row of params.rows) {
      const unit = row.unit;
      const unitCode = String(unit.unitCode ?? '').trim();
      let photos: string[] = [];
      try {
        photos = verifiedPhotoUrls(unitCode, unit.photos, this.env);
      } catch (error) {
        // A unit without verified R2 photos is held back, never sent photo-less.
        skipped.push({ phone: '', unitCode, reason: (error as Error).message });
        continue;
      }
      photoCount += photos.length;

      for (const recipient of row.recipients) {
        const phone = String(recipient.phone ?? '').trim();
        const digits = normalizePhone(phone);
        if (digits.length < 8) {
          skipped.push({ phone, unitCode, reason: 'invalid_phone' });
          continue;
        }
        const dedupeKey = `${unitCode}:${digits}`;
        if (seen.has(dedupeKey)) {
          skipped.push({ phone, unitCode, reason: 'duplicate_recipient' });
          continue;
        }
        if (alreadySentToday(existingJobs, phone, unitCode, dayIso)) {
          skipped.push({ phone, unitCode, reason: 'already_sent_today' });
          continue;
        }
        seen.add(dedupeKey);

        const text = sanitizeOutboundMessage(
          buildUnitCard({ ...unit, unitCode }, recipient.name ?? null),
          unit,
        );
        assertNoOwnerLeak(text, unit);
        messages.push({ phone, unitCode, text });
      }
    }

    if (messages.length === 0) {
      throw new DispatchJobError('nothing_to_send', 'every recipient was skipped; nothing to preview');
    }

    const { min, max } = pacingBounds(this.env);
    const averageDelay = (min + max) / 2;
    const expiresAt = new Date(now.getTime() + jobTtlSeconds(this.env) * 1000).toISOString();

    const job: DispatchJob = {
      jobId,
      kind: params.kind,
      line,
      createdAt: now.toISOString(),
      expiresAt,
      status: 'previewed',
      messages,
      skipped,
      outcomes: [],
      requestedBy: params.requestedBy,
    };
    this.deps.store.put(job);

    return {
      jobId,
      recipientCount: messages.length,
      line,
      sampleMessage: messages[0].text,
      estimatedDurationSec: Math.max(0, Math.round((messages.length - 1) * averageDelay)),
      expiresAt,
      skipped,
      photoCount,
    };
  }

  /**
   * The only send path. A valid, unexpired, unconfirmed jobId is required, and
   * the run is paced, capped, stoppable and logged per recipient.
   */
  async confirm(params: { jobId: string; confirmedBy: string }): Promise<DispatchCampaignStatus> {
    const job = this.deps.store.get(String(params.jobId ?? '').trim());
    if (!job) {
      // The store is in memory: a restart drops every preview. Say that plainly,
      // because "unknown job" reads as a typo and leaves the admin guessing.
      throw new DispatchJobError(
        'expired_preview',
        'This preview expired and nothing was sent: the dispatcher restarted since it was built, so the jobId no longer exists. Run the preview again to get a new jobId.',
      );
    }

    const now = this.now();
    if (new Date(job.expiresAt).getTime() <= now.getTime()) {
      job.status = 'expired';
      throw new DispatchJobError('expired_job', 'this preview expired; run it again');
    }
    if (job.status === 'stopped') throw new DispatchJobError('stopped_job', 'this job was stopped');
    if (job.status === 'running' || job.status === 'completed' || job.confirmedAt) {
      throw new DispatchJobError('already_confirmed', 'this jobId was already confirmed');
    }
    if (!this.deps.send) throw new DispatchJobError('invalid_request', 'no sender configured');

    job.confirmedAt = now.toISOString();
    job.status = 'running';

    /** stop() may run mid-flight; the store is the truth, not this local. */
    const isStopped = () => this.deps.store.get(job.jobId)?.status === 'stopped';

    const dailyCap = resolveDailyCap(this.env);
    const { min, max } = pacingBounds(this.env);
    const sentPhones = new Set<string>();

    for (let index = 0; index < job.messages.length; index += 1) {
      const message = job.messages[index];

      // Re-read the job: stop() and status reads share this object.
      if (isStopped()) {
        this.record(job, message, 'skipped', 'stopped_by_admin');
        continue;
      }

      const dayIso = this.now().toISOString().slice(0, 10);
      if (sentCountOn(this.deps.store.all(), dayIso) >= dailyCap) {
        this.record(job, message, 'skipped', 'daily_cap_reached');
        continue;
      }
      if (sentPhones.has(message.phone)) {
        this.record(job, message, 'skipped', 'duplicate_recipient');
        continue;
      }

      // Anti-ban pacing: randomized gap between sends, never a burst.
      if (index > 0) {
        const delaySec = min + this.random() * (max - min);
        await this.sleep(Math.round(delaySec * 1000));
      }

      try {
        assertNoOwnerLeak(message.text);
        const result = await this.deps.send(job.line, message.phone, message.text);
        if (result.ok) {
          sentPhones.add(message.phone);
          this.record(job, message, 'sent', undefined, result.messageId);
        } else {
          this.record(job, message, 'failed', result.error || 'gateway_send_failed');
        }
      } catch (error) {
        this.record(job, message, 'failed', (error as Error).message);
      }
    }

    if (!isStopped()) job.status = 'completed';
    return this.status(job.jobId);
  }

  private record(
    job: DispatchJob,
    message: DispatchJob['messages'][number],
    status: DispatchOutcome['status'],
    error?: string,
    messageId?: string,
  ): void {
    job.outcomes.push({
      jobId: job.jobId,
      unitCode: message.unitCode,
      phone: message.phone,
      status,
      at: this.now().toISOString(),
      ...(error ? { error } : {}),
      ...(messageId ? { messageId } : {}),
    });
  }

  /** Intent 3 — campaign status with counts and an immediate STOP. */
  async status(jobId: string): Promise<DispatchCampaignStatus> {
    const job = this.deps.store.get(String(jobId ?? '').trim());
    if (!job) throw new DispatchJobError('unknown_job', 'unknown jobId');
    const replied = this.deps.countReplies ? await this.deps.countReplies(job.jobId) : 0;
    const count = (status: DispatchOutcome['status']) =>
      job.outcomes.filter((outcome) => outcome.status === status).length;
    return {
      jobId: job.jobId,
      line: job.line,
      status: job.status,
      sent: count('sent'),
      failed: count('failed'),
      skipped: count('skipped'),
      replied,
      pending: Math.max(0, job.messages.length - job.outcomes.length),
      outcomes: job.outcomes,
    };
  }

  /** STOP by jobId. Takes effect before the next recipient in a running job. */
  async stop(jobId: string): Promise<DispatchCampaignStatus> {
    const job = this.deps.store.get(String(jobId ?? '').trim());
    if (!job) throw new DispatchJobError('unknown_job', 'unknown jobId');
    if (job.status !== 'completed' && job.status !== 'expired') job.status = 'stopped';
    return this.status(job.jobId);
  }
}

export const DEFAULT_DISPATCH_CAP = DEFAULT_DISPATCH_DAILY_CAP;
