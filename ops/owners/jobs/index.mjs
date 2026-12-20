/**
 * Sierra Estates, owner fleet: the job registry.
 *
 * A job is one question an owner asks production every day. Adding a job is
 * adding a file here and a line in this map; nothing else changes, and an owner
 * with no job listed is an owner that is not running yet.
 *
 * Today exactly one owner has a job. The other six are rostered, bounded and
 * documented, and are deliberately not scheduled (see ops/owners/README.md).
 */

import * as catalogueBySource from './catalogue-by-source.mjs';

/** owner id -> job id -> job module */
export const JOBS = {
  inventory: {
    [catalogueBySource.JOB_ID]: catalogueBySource,
  },
};

export function findJob(ownerId, jobId) {
  const forOwner = JOBS[ownerId];
  if (!forOwner) return { ok: false, error: `owner "${ownerId}" has no jobs registered` };
  const job = forOwner[jobId];
  if (!job) {
    const known = Object.keys(forOwner);
    return {
      ok: false,
      error: `owner "${ownerId}" has no job "${jobId}" (known: ${known.join(', ')})`,
    };
  }
  return { ok: true, job };
}

export function listJobs() {
  return Object.entries(JOBS).flatMap(([owner, jobs]) =>
    Object.values(jobs).map((job) => ({
      owner,
      id: job.JOB_ID,
      title: job.meta?.title || job.JOB_ID,
      question: job.meta?.question || '',
    })),
  );
}
