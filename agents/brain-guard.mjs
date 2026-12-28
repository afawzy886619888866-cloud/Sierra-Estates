#!/usr/bin/env node
/**
 * Sierra Estates: the brain guard.
 *
 * BRAIN.md is the map of this project: what exists, what is live, what is
 * broken, who owns what, and the rules. Until now nothing made anyone open it,
 * so tools entered the repo and worked without it. This is the check that makes
 * reading it a gate instead of a wish:
 *
 *   node agents/brain-guard.mjs --agent analytics
 *
 * A record is a small file, `agents/brain-reads/<agent>.json`, written by
 * `agents/read-brain.mjs` after it prints the whole document. It names the
 * sections that were on screen and when it happened, so:
 *
 *   - an agent with no record does not run;
 *   - a record that does not name every section in the document today is
 *     refused, because a section nobody read is the part that gets missed;
 *   - a record older than a week is refused, because a week-old map is a guess.
 *
 * It deliberately does NOT compare the sha256 of the file. The Brain rebuilds
 * itself on every merge and every six hours, so its bytes change while its content
 * does not; a gate on the hash would fail every run for a timestamp. The record
 * still stores the hash and the rebuild time, so the audit trail says exactly
 * which document was on screen.
 *
 * Exits 5 when the Brain has not been read, 0 when it has, 2 on a usage error.
 * The runner calls this before a job starts; the workflow calls it before the
 * runner, so a refused run is red in the Actions list too.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export const BRAIN_FILE = 'BRAIN.md';
export const ACK_DIR = 'agents/brain-reads';
/** A read older than this is a guess: the system moves daily. */
export const MAX_AGE_DAYS = 7;

export function brainPath(root = ROOT) {
  return path.join(root, BRAIN_FILE);
}

export function ackPath(agentId, root = ROOT) {
  return path.join(root, ACK_DIR, `${agentId}.json`);
}

/** The sha256 of BRAIN.md as it is on disk right now: for the record, not the gate. */
export function brainSha(root = ROOT) {
  return crypto.createHash('sha256').update(fs.readFileSync(brainPath(root))).digest('hex');
}

/** Every `## ` heading, in order: the sections a reader has to have seen. */
export function brainSections(root = ROOT) {
  return fs
    .readFileSync(brainPath(root), 'utf8')
    .split('\n')
    .filter((line) => /^##\s+\S/.test(line))
    .map((line) => line.replace(/^##\s+/, '').trim());
}

/** The record an agent left behind, or null. A broken file is no record. */
export function readAck(agentId, root = ROOT) {
  try {
    return JSON.parse(fs.readFileSync(ackPath(agentId, root), 'utf8'));
  } catch {
    return null;
  }
}

const short = (sha) => (typeof sha === 'string' && sha.length >= 8 ? sha.slice(0, 8) : String(sha ?? 'unknown'));

/**
 * @returns {{ok: boolean, sha: string|null, sections: string[], ack: object|null, problems: string[]}}
 */
export function checkBrain({ agentId, root = ROOT, now = Date.now() } = {}) {
  const problems = [];
  let sha = null;
  let sections = [];

  try {
    sha = brainSha(root);
    sections = brainSections(root);
  } catch (err) {
    return {
      ok: false,
      sha: null,
      sections: [],
      ack: null,
      problems: [`${BRAIN_FILE} could not be read at ${root}: ${err.message}. Nothing runs without it.`],
    };
  }

  if (sections.length === 0) {
    problems.push(`${BRAIN_FILE} has no "## " sections, so there is nothing in it to have read.`);
  }

  const ack = readAck(agentId, root);
  if (!ack) {
    problems.push(
      `${agentId} has no Brain read on record. Run: node agents/read-brain.mjs --agent ${agentId}`,
    );
  } else if (ack.agent !== agentId) {
    problems.push(`the record in ${ACK_DIR}/${agentId}.json is for "${ack.agent}", not ${agentId}.`);
  } else {
    const read = Array.isArray(ack.sections) ? ack.sections : [];
    const missing = sections.filter((title) => !read.includes(title));
    if (missing.length > 0) {
      problems.push(
        `the record covers ${read.length} of ${sections.length} sections, so it is not a full read. Missing: ${missing.join(' · ')}. Run node agents/read-brain.mjs --agent ${agentId}`,
      );
    }
    // AGENTS.md: a record is stale when the Brain gains OR loses a section.
    // A section that disappeared since the read is as much a stale map as one
    // that appeared, so the set has to match in both directions.
    const removed = read.filter((title) => !sections.includes(title));
    if (removed.length > 0) {
      problems.push(
        `the record names ${removed.length} section(s) that ${BRAIN_FILE} no longer has, so it is stale. Removed: ${removed.join(' · ')}. Run node agents/read-brain.mjs --agent ${agentId}`,
      );
    }

    const readAt = Date.parse(String(ack.read_at ?? ''));
    const ageDays = Number.isFinite(readAt) ? (now - readAt) / 86_400_000 : Number.POSITIVE_INFINITY;
    if (!(ageDays <= MAX_AGE_DAYS)) {
      const age = Number.isFinite(ageDays) ? `${Math.floor(ageDays)} days` : 'an unknown time';
      problems.push(
        `the record is ${age} old and this gate takes a week at most. Run node agents/read-brain.mjs --agent ${agentId}`,
      );
    }
  }

  return { ok: problems.length === 0, sha, sections, ack, problems };
}

function main(argv) {
  const index = argv.indexOf('--agent');
  const agentId = index >= 0 ? argv[index + 1] : null;
  if (!agentId) {
    console.error('usage: node agents/brain-guard.mjs --agent <agent id from agents/fleet.json>');
    return 2;
  }

  const result = checkBrain({ agentId });
  if (!result.ok) {
    console.log(`brain guard: ${agentId} has not read ${BRAIN_FILE}.`);
    for (const problem of result.problems) console.log(`  - ${problem}`);
    console.log('Nothing ran, nothing was written.');
    return 5;
  }

  console.log(
    `brain guard: ${agentId} has a Brain read on record - ${result.sections.length} sections, read ${result.ack.read_at} by ${result.ack.by ?? 'unknown'} at ${short(result.ack.brain_sha)}.`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
