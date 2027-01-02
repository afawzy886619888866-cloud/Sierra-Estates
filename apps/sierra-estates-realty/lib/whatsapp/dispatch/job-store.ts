/**
 * Where a preview lives until the admin confirms it.
 *
 * WHY in-memory by default: a job is short-lived (minutes), belongs to one
 * running process, and must never be replayed after a restart — a lost job is a
 * preview the admin runs again, which is the safe direction. The interface is
 * the seam a durable store (public.whatsapp_dispatch_jobs, see the migration)
 * plugs into without touching the dispatcher.
 */

import type { DispatchJob, DispatchOutcome } from '@/lib/whatsapp/dispatch/types';

export interface DispatchJobStore {
  put(job: DispatchJob): void;
  get(jobId: string): DispatchJob | undefined;
  /** Mutate a job in place; returns the job, or undefined when it is gone. */
  update(jobId: string, patch: (job: DispatchJob) => void): DispatchJob | undefined;
  all(): DispatchJob[];
}

export class InMemoryDispatchJobStore implements DispatchJobStore {
  private readonly jobs = new Map<string, DispatchJob>();

  put(job: DispatchJob): void {
    this.jobs.set(job.jobId, job);
  }

  get(jobId: string): DispatchJob | undefined {
    return this.jobs.get(jobId);
  }

  update(jobId: string, patch: (job: DispatchJob) => void): DispatchJob | undefined {
    const job = this.jobs.get(jobId);
    if (!job) return undefined;
    patch(job);
    return job;
  }

  all(): DispatchJob[] {
    return Array.from(this.jobs.values());
  }
}

/** Normalize an Egyptian or international number to bare digits for dedupe. */
export function normalizePhone(raw: string): string {
  let digits = String(raw ?? '').replace(/\D/g, '');
  while (digits.startsWith('00')) digits = digits.slice(2);
  if (/^01[0125]\d{8}$/.test(digits)) return `20${digits.slice(1)}`;
  if (/^1[0125]\d{8}$/.test(digits)) return `20${digits}`;
  return digits;
}

/** True when this phone already received this unit today, from any job. */
export function alreadySentToday(
  jobs: readonly DispatchJob[],
  phone: string,
  unitCode: string,
  dayIso: string,
): boolean {
  const digits = normalizePhone(phone);
  return jobs.some((job) =>
    job.outcomes.some(
      (outcome: DispatchOutcome) =>
        outcome.status === 'sent' &&
        outcome.unitCode === unitCode &&
        normalizePhone(outcome.phone) === digits &&
        outcome.at.slice(0, 10) === dayIso,
    ),
  );
}

/** How many messages actually left today across every job. */
export function sentCountOn(jobs: readonly DispatchJob[], dayIso: string): number {
  return jobs.reduce(
    (total, job) =>
      total + job.outcomes.filter((o) => o.status === 'sent' && o.at.slice(0, 10) === dayIso).length,
    0,
  );
}
