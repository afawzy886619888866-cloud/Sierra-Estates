/**
 * Closed-Loop `agent_jobs` Execution Engine for OpenClaw COO.
 *
 * State machine backed by `public.agent_jobs` (migration 20261230_162_agent_jobs.sql):
 *   pending -> running -> verified_done (ONLY when proof_of_execution passes validation)
 *                      -> failed_retry  (while attempts < max_attempts, default 2)
 *                      -> escalated     (when attempts >= max_attempts -> alert Ahmed on line-2)
 *
 * R3 honesty: never reports verified_done without verified proof_of_execution.
 * R51 safety: uses `@sierra-estates/db` exclusively, never reads service-role keys directly.
 */

import { randomUUID } from 'node:crypto';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';

export const AGENT_JOBS_TABLE = 'agent_jobs' as const;
export const DEFAULT_MAX_ATTEMPTS = 2;

export type AgentJobStatus = 'pending' | 'running' | 'verified_done' | 'failed_retry' | 'escalated';

export interface ProofOfExecution {
  verified: boolean;
  verifier: string;
  checkedAt: string;
  evidenceSummary: string;
  artifact?: string;
  recordId?: string;
  metrics?: Record<string, number | string | boolean>;
}

export interface AgentJobRow {
  id: string;
  job_type: string;
  arm: string;
  payload: Record<string, unknown>;
  status: AgentJobStatus;
  attempts: number;
  max_attempts: number;
  proof_of_execution: ProofOfExecution | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAgentJobInput {
  jobType: string;
  arm: string;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
}

export interface CeoEscalationAlert {
  channel: 'line-2';
  recipient: 'Ahmed Fawzy (CEO)';
  jobId: string;
  jobType: string;
  arm: string;
  attempts: number;
  maxAttempts: number;
  blocker: string;
  escalatedAt: string;
  summaryText: string;
}

export interface AgentJobStore {
  create(input: Omit<AgentJobRow, 'id' | 'created_at' | 'updated_at'> & { id?: string }): Promise<AgentJobRow>;
  get(id: string): Promise<AgentJobRow | null>;
  update(id: string, patch: Partial<AgentJobRow>): Promise<AgentJobRow>;
  listByStatus(statuses: AgentJobStatus[], limit?: number): Promise<AgentJobRow[]>;
}

/**
 * Validates that a job's proof_of_execution contains real verification evidence.
 * Prevents "optimistic green" completions (R3 / R46).
 */
export function isValidProofOfExecution(proof: unknown): proof is ProofOfExecution {
  if (!proof || typeof proof !== 'object') return false;
  const p = proof as Partial<ProofOfExecution>;
  if (p.verified !== true) return false;
  if (typeof p.verifier !== 'string' || p.verifier.trim().length === 0) return false;
  if (typeof p.checkedAt !== 'string' || p.checkedAt.trim().length === 0) return false;
  if (typeof p.evidenceSummary !== 'string' || p.evidenceSummary.trim().length === 0) return false;
  return true;
}

/** Build the structured line-2 escalation alert sent to Ahmed Fawzy when retries are exhausted. */
export function buildCeoEscalationAlert(job: AgentJobRow): CeoEscalationAlert {
  const escalatedAt = job.updated_at || new Date().toISOString();
  const blocker = job.error_message || 'unknown_execution_blocker';
  return {
    channel: 'line-2',
    recipient: 'Ahmed Fawzy (CEO)',
    jobId: job.id,
    jobType: job.job_type,
    arm: job.arm,
    attempts: job.attempts,
    maxAttempts: job.max_attempts,
    blocker,
    escalatedAt,
    summaryText: [
      `[OpenClaw COO Escalation | line-2]`,
      `Job: ${job.job_type} (${job.arm})`,
      `ID: ${job.id}`,
      `Attempts: ${job.attempts}/${job.max_attempts} exhausted`,
      `Exact Blocker: ${blocker}`,
    ].join('\n'),
  };
}

/** In-memory `agent_jobs` store for deterministic unit tests and dry-runs. */
export function createInMemoryAgentJobStore(): AgentJobStore {
  const map = new Map<string, AgentJobRow>();

  return {
    async create(input) {
      const now = new Date().toISOString();
      const row: AgentJobRow = {
        id: input.id ?? randomUUID(),
        job_type: input.job_type,
        arm: input.arm,
        payload: input.payload,
        status: input.status,
        attempts: input.attempts,
        max_attempts: input.max_attempts,
        proof_of_execution: input.proof_of_execution,
        error_message: input.error_message,
        created_at: now,
        updated_at: now,
      };
      map.set(row.id, row);
      return { ...row };
    },

    async get(id) {
      const row = map.get(id);
      return row ? { ...row } : null;
    },

    async update(id, patch) {
      const existing = map.get(id);
      if (!existing) throw new Error(`agent_jobs row not found: ${id}`);
      const updated: AgentJobRow = {
        ...existing,
        ...patch,
        updated_at: new Date().toISOString(),
      };
      map.set(id, updated);
      return { ...updated };
    },

    async listByStatus(statuses, limit = 50) {
      const allowed = new Set(statuses);
      return Array.from(map.values())
        .filter((r) => allowed.has(r.status))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, limit)
        .map((r) => ({ ...r }));
    },
  };
}

/** Live Supabase store over `public.agent_jobs` using `@sierra-estates/db`. */
export function createSupabaseAgentJobStore(): AgentJobStore {
  const requireClient = () => {
    if (!isSupabaseAdminConfigured()) {
      throw new Error('Supabase admin client is not configured for agent_jobs.');
    }
    return getSupabaseAdmin();
  };

  return {
    async create(input) {
      const sb = requireClient();
      const { data, error } = await sb
        .from(AGENT_JOBS_TABLE)
        .insert({
          job_type: input.job_type,
          arm: input.arm,
          payload: input.payload,
          status: input.status,
          attempts: input.attempts,
          max_attempts: input.max_attempts,
          proof_of_execution: input.proof_of_execution,
          error_message: input.error_message,
        })
        .select('*')
        .single();
      if (error || !data) throw new Error(error?.message || 'Failed to insert agent_jobs row');
      return data as AgentJobRow;
    },

    async get(id) {
      const sb = requireClient();
      const { data, error } = await sb
        .from(AGENT_JOBS_TABLE)
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as AgentJobRow | null) ?? null;
    },

    async update(id, patch) {
      const sb = requireClient();
      const { data, error } = await sb
        .from(AGENT_JOBS_TABLE)
        .update({
          ...patch,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) throw new Error(error?.message || `Failed to update agent_jobs row ${id}`);
      return data as AgentJobRow;
    },

    async listByStatus(statuses, limit = 50) {
      const sb = requireClient();
      const { data, error } = await sb
        .from(AGENT_JOBS_TABLE)
        .select('*')
        .in('status', statuses)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return (data ?? []) as AgentJobRow[];
    },
  };
}

/**
 * Closed-loop controller for `public.agent_jobs`.
 */
export class AgentJobsController {
  private readonly store: AgentJobStore;

  constructor(store: AgentJobStore = createSupabaseAgentJobStore()) {
    this.store = store;
  }

  public async enqueue(input: CreateAgentJobInput): Promise<AgentJobRow> {
    const maxAttempts = Math.max(1, Math.min(5, input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
    return this.store.create({
      job_type: input.jobType,
      arm: input.arm,
      payload: input.payload ?? {},
      status: 'pending',
      attempts: 0,
      max_attempts: maxAttempts,
      proof_of_execution: null,
      error_message: null,
    });
  }

  public async beginAttempt(jobId: string): Promise<AgentJobRow> {
    const current = await this.store.get(jobId);
    if (!current) throw new Error(`Job ${jobId} not found`);
    if (current.status === 'verified_done' || current.status === 'escalated') {
      throw new Error(`Job ${jobId} is already in terminal state "${current.status}"`);
    }
    return this.store.update(jobId, {
      status: 'running',
      attempts: current.attempts + 1,
      error_message: null,
    });
  }

  public async markVerifiedDone(
    jobId: string,
    proof: ProofOfExecution,
  ): Promise<{ ok: boolean; job: AgentJobRow; escalation?: CeoEscalationAlert }> {
    if (!isValidProofOfExecution(proof)) {
      const failed = await this.recordFailure(
        jobId,
        'proof_of_execution_missing_or_unverified',
      );
      return { ok: false, job: failed.job, escalation: failed.escalation };
    }
    const job = await this.store.update(jobId, {
      status: 'verified_done',
      proof_of_execution: proof,
      error_message: null,
    });
    return { ok: true, job };
  }

  public async recordFailure(
    jobId: string,
    errorMessage: string,
  ): Promise<{ job: AgentJobRow; escalated: boolean; escalation?: CeoEscalationAlert }> {
    const current = await this.store.get(jobId);
    if (!current) throw new Error(`Job ${jobId} not found`);

    const cleanedError = String(errorMessage || 'unknown_error').slice(0, 1000);
    const shouldEscalate = current.attempts >= current.max_attempts;
    const nextStatus: AgentJobStatus = shouldEscalate ? 'escalated' : 'failed_retry';

    const updated = await this.store.update(jobId, {
      status: nextStatus,
      error_message: cleanedError,
    });

    if (shouldEscalate) {
      return {
        job: updated,
        escalated: true,
        escalation: buildCeoEscalationAlert(updated),
      };
    }

    return { job: updated, escalated: false };
  }

  /**
   * Closed-loop runner: executes a job with automatic retry up to `max_attempts`
   * (default 2), enforces proof-of-execution verification before `verified_done`,
   * and returns a structured CEO escalation alert for `line-2` if retries exhaust.
   */
  public async runClosedLoop(
    jobId: string,
    executor: (job: AgentJobRow) => Promise<ProofOfExecution | null>,
    options?: { onEscalate?: (alert: CeoEscalationAlert) => Promise<void> | void },
  ): Promise<{
    ok: boolean;
    job: AgentJobRow;
    history: AgentJobStatus[];
    escalation?: CeoEscalationAlert;
  }> {
    const history: AgentJobStatus[] = [];
    let current = await this.store.get(jobId);
    if (!current) throw new Error(`Job ${jobId} not found`);

    while (current.status === 'pending' || current.status === 'failed_retry') {
      const running = await this.beginAttempt(current.id);
      history.push(running.status);

      try {
        const proof = await executor(running);
        if (!isValidProofOfExecution(proof)) {
          const failed = await this.recordFailure(
            running.id,
            'proof_of_execution_missing_or_unverified',
          );
          current = failed.job;
          history.push(current.status);
          if (failed.escalated && failed.escalation) {
            await options?.onEscalate?.(failed.escalation);
            return { ok: false, job: current, history, escalation: failed.escalation };
          }
          continue;
        }

        const completed = await this.markVerifiedDone(running.id, proof);
        current = completed.job;
        history.push(current.status);
        return { ok: completed.ok, job: current, history, escalation: completed.escalation };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const failed = await this.recordFailure(running.id, msg);
        current = failed.job;
        history.push(current.status);
        if (failed.escalated && failed.escalation) {
          await options?.onEscalate?.(failed.escalation);
          return { ok: false, job: current, history, escalation: failed.escalation };
        }
      }
    }

    return {
      ok: current.status === 'verified_done',
      job: current,
      history,
      ...(current.status === 'escalated' ? { escalation: buildCeoEscalationAlert(current) } : {}),
    };
  }

  public async listActionable(limit = 50): Promise<AgentJobRow[]> {
    return this.store.listByStatus(['pending', 'running', 'failed_retry', 'escalated'], limit);
  }
}
