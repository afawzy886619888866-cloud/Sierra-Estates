/**
 * R38 — a dedupe window is shorter than the interval between the runs it guards
 * (RULES.md).
 *
 * The failure (2026-12-22): a once-a-day ingest slot skipped itself on a 12-hour
 * dedupe guard and nobody noticed for hours. A dedupe window is meant to stop
 * two schedulers doing the same work twice; when the window is as long as the
 * job's own cadence it stops the job instead, and it does so by recording an
 * honest-looking `skipped` run.
 *
 * The cadence read here is `expectedEveryMinutes`, the same field the staleness
 * guard reads, so a job cannot be scheduled in one place and bounded in another.
 *
 * What this does NOT catch, said plainly: a window that is merely large against
 * the cadence. `memory-consolidation` runs daily with a 12-hour window — half its
 * interval, the same ratio that burned — and passes. The ratios on main are
 * listed in docs/RULES-GAPS.md so the near-misses are visible even though this
 * guard cannot call them wrong.
 */
import { isEntrypoint, lineOf, main, matches, readText } from './lib.mjs';

export const id = 'r38-dedupe-window-under-cadence';
export const title = 'a dedupe window is shorter than the interval between the runs it guards';

export const JOBS_FILE = 'apps/sierra-estates-realty/lib/server/automation-jobs.ts';

/** Every job entry, with the fields this rule needs and the line it starts on. */
export function jobs(text) {
  const out = [];
  for (const m of matches(text, /\{\s*\n\s*name: '([^']+)',([\s\S]*?)\n {4}\},/g)) {
    const body = m.groups[2];
    const dedupe = /dedupeHours: ([\d.]+)/.exec(body);
    const every = /expectedEveryMinutes: (\d+)/.exec(body);
    out.push({
      name: m.groups[1],
      line: lineOf(text, m.index),
      dedupeHours: dedupe ? Number(dedupe[1]) : null,
      expectedEveryMinutes: every ? Number(every[1]) : null,
    });
  }
  return out;
}

export function check() {
  const text = readText(JOBS_FILE);
  const violations = [];
  const parsed = jobs(text);
  if (parsed.length === 0) {
    violations.push({ file: JOBS_FILE, line: 1, why: 'no job entries could be read, so this guard checked nothing' });
    return violations;
  }
  for (const job of parsed) {
    if (!job.dedupeHours) continue;
    // No declared cadence: the interval is unknown, so the window cannot be
    // bounded here. Those jobs are named in docs/RULES-GAPS.md instead.
    if (job.expectedEveryMinutes === null) continue;
    const windowMinutes = job.dedupeHours * 60;
    if (windowMinutes >= job.expectedEveryMinutes) {
      violations.push({
        file: JOBS_FILE,
        line: job.line,
        why:
          `\`${job.name}\` dedupes for ${job.dedupeHours}h (${windowMinutes} min) but is expected every ` +
          `${job.expectedEveryMinutes} min — the window outlives the cadence, so the job can skip its own next run`,
      });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
