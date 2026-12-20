#!/usr/bin/env node
/**
 * Sierra Estates, owner fleet: the runner.
 *
 *   node ops/owners/run.mjs <owner> <job> [--json] [--trace] [--out FILE]
 *   node ops/owners/run.mjs --list
 *
 * It does three things and nothing else: loads the roster, checks that the
 * owner may run the job, and runs it against production read-only. The roster
 * is the permission: an owner that is not in .github/agents/roster.yml cannot
 * run, and an endpoint that is not in its api_access cannot be called.
 *
 * Exit codes: 0 = the job produced numbers, 1 = it produced none, 2 = the
 * request was not a job this owner has.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadRoster, EXPECTED_OWNER_IDS } from './lib/roster.mjs';
import { findJob, listJobs } from './jobs/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

function parseArgs(argv) {
  const args = { positional: [], json: false, trace: false, out: null, list: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') args.json = true;
    else if (arg === '--trace') args.trace = true;
    else if (arg === '--list') args.list = true;
    else if (arg === '--out') args.out = argv[++i];
    else if (arg.startsWith('--out=')) args.out = arg.slice('--out='.length);
    else if (arg.startsWith('-')) throw new Error(`unknown flag ${arg}`);
    else args.positional.push(arg);
  }
  return args;
}

function usage() {
  return [
    'usage: node ops/owners/run.mjs <owner> <job> [--json] [--trace] [--out FILE]',
    '       node ops/owners/run.mjs --list',
    '',
    `owners: ${EXPECTED_OWNER_IDS.join(', ')}`,
    'jobs:',
    ...listJobs().map((job) => `  ${job.owner} ${job.id}  ${job.title}`),
  ].join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.list) {
    console.log(usage());
    return 0;
  }
  if (args.positional.length !== 2) {
    console.error(usage());
    return 2;
  }

  const [ownerId, jobId] = args.positional;
  const roster = loadRoster(ROOT);
  const owner = roster.owners.get(ownerId);
  if (!owner) {
    console.error(`no owner "${ownerId}" in ${roster.path}`);
    console.error(usage());
    return 2;
  }

  const found = findJob(ownerId, jobId);
  if (!found.ok) {
    console.error(found.error);
    return 2;
  }

  const result = await found.job.run({ root: ROOT, owner, env: process.env });
  const text = found.job.render(result);

  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, `${text}\n`);
  }

  if (args.json) {
    console.log(JSON.stringify({ ...result, text }, null, 2));
  } else {
    console.log(text);
  }

  if (args.trace) {
    console.error('\n-- trace --');
    for (const entry of result.trace) {
      const mark = entry.ok ? 'ok  ' : 'FAIL';
      console.error(`${mark} ${entry.request}${entry.error ? ` (${entry.error})` : ''}`);
    }
  }

  return result.status === 'unavailable' ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    console.error(err?.stack || String(err));
    process.exitCode = 1;
  });
