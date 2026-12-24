/**
 * Sierra Estates — Daily Brief: the memory that makes "what changed since
 * yesterday" possible.
 * ─────────────────────────────────────────────────────────────────────────────
 * WHERE YESTERDAY'S NUMBERS LIVE
 *   ops/brain/snapshots/<YYYY-MM-DD>.json   (one file per run, on the
 *   `brain-snapshots` branch: main is protected, so the workflow fetches that
 *   branch into the working tree before it builds)
 *   override the directory with BRAIN_SNAPSHOT_DIR.
 *
 * Why a file and not a table: the brief must not write to a production table,
 * so the snapshot store is a plain JSON file in the repo. It is durable, it
 * diffs in git like any other file, and a run can read the most recent earlier
 * snapshot back without any credentials. The day the owner wants the history in
 * the database, apply ops/brain/sql/brain_brief_snapshots.sql (written but
 * deliberately NOT placed in supabase/migrations, so no migration runner picks
 * it up) and switch BRAIN_SNAPSHOT_STORE=table — the record shape is identical.
 *
 * Shape:
 *   {
 *     "version": 1,
 *     "date": "2026-12-19",
 *     "generated_at": "2026-12-18T22:31:04.000Z",
 *     "source_mode": "public",
 *     "metrics": { "owner.sends_24h": 12, "demand.leads_in_24h": 7, ... }
 *   }
 *
 * Only numbers the run actually computed are stored. A metric that could not be
 * computed is absent, never 0 — so a missing key in yesterday's file means "was
 * not computed", which is a different thing from "was zero".
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SNAPSHOT_DIR = path.resolve(HERE, '..', 'snapshots');

const DATE_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;

export function snapshotDir(env = process.env) {
  return env.BRAIN_SNAPSHOT_DIR ? path.resolve(env.BRAIN_SNAPSHOT_DIR) : DEFAULT_SNAPSHOT_DIR;
}

export function snapshotPath(dir, date) {
  return path.join(dir, `${date}.json`);
}

/** Read one snapshot, or null when the file is absent or unreadable. */
export async function readSnapshot(dir, date) {
  try {
    const raw = await fs.readFile(snapshotPath(dir, date), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.metrics !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * The most recent snapshot strictly before `date`.
 * This is what "yesterday" means here: the previous run that actually wrote
 * numbers, which may be several days back.
 */
export async function readPreviousSnapshot(dir, date) {
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return null;
  }
  const dates = names
    .map((n) => DATE_FILE.exec(n))
    .filter(Boolean)
    .map((m) => m[1])
    .filter((d) => d < date)
    .sort();
  for (let i = dates.length - 1; i >= 0; i -= 1) {
    const snap = await readSnapshot(dir, dates[i]);
    if (snap) return snap;
  }
  return null;
}

export async function writeSnapshot(dir, snapshot) {
  await fs.mkdir(dir, { recursive: true });
  const target = snapshotPath(dir, snapshot.date);
  await fs.writeFile(target, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  return target;
}

/**
 * Compare two snapshots metric by metric.
 * Returns entries for metrics present in BOTH — a metric that was missing
 * yesterday has no delta to report, and saying "+7 vs nothing" would be a
 * fabricated comparison.
 */
export function diffSnapshots(previous, current) {
  if (!previous || !current) return [];
  // Two source modes count two different denominators: the public feed's
  // publish-gated subset against the whole listings table. A delta between them
  // is not a change, it is two numbers that are not the same quantity — so it
  // prints nothing rather than a false "-4,270 vs yesterday".
  if (previous.source_mode && current.source_mode && previous.source_mode !== current.source_mode) {
    return [];
  }
  const out = [];
  for (const [key, value] of Object.entries(current.metrics || {})) {
    if (!(key in (previous.metrics || {}))) continue;
    const before = previous.metrics[key];
    if (typeof value !== 'number' || typeof before !== 'number') continue;
    out.push({ key, before, after: value, delta: value - before });
  }
  return out;
}
