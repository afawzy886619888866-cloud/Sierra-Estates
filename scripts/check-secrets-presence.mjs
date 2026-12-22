#!/usr/bin/env node
/**
 * Which names the code reads are missing from this repository's secret store.
 *
 * Why this is a separate script and not part of CI: GitHub does not let a
 * workflow read the list of repository secrets. `GITHUB_TOKEN` can read a
 * repository's contents, not its secrets, so a check that runs in Actions can
 * prove the NAMES agree with each other (scripts/guards/r10-env-contract.mjs)
 * but cannot prove a value exists. This script runs where `gh` is authenticated
 * with admin rights, which is the operator's machine.
 *
 *   node scripts/check-secrets-presence.mjs --repo afawzy886619888866-cloud/Sierra-Estates
 *
 * It prints NAMES ONLY. It never reads, prints or transmits a value.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const CONTRACT = '.github/env-contract.json';

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1] ?? fallback;
}

function ghList(kind, repo) {
  try {
    const out = execFileSync('gh', [kind, 'list', '--repo', repo, '--json', 'name'], { encoding: 'utf8' });
    return new Set(JSON.parse(out).map((row) => row.name));
  } catch (err) {
    console.error(`could not list ${kind} for ${repo}: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}

const repo = arg('repo');
if (!repo) {
  console.error('usage: node scripts/check-secrets-presence.mjs --repo <owner/repo>');
  process.exit(2);
}
if (!fs.existsSync(CONTRACT)) {
  console.error(`${CONTRACT} is missing — it is the list of names this repo reads.`);
  process.exit(2);
}

const contract = JSON.parse(fs.readFileSync(CONTRACT, 'utf8'));
const secrets = ghList('secret', repo);
const variables = ghList('variable', repo);

const missingSecrets = contract.secrets.filter((s) => !secrets.has(s.name)).map((s) => s.name);
const missingVariables = contract.variables.filter((v) => !variables.has(v.name)).map((v) => v.name);
const unusedSecrets = [...secrets].filter((n) => !contract.secrets.some((s) => s.name === n));

console.log(`repository: ${repo}`);
console.log(`declared secrets: ${contract.secrets.length}, present: ${secrets.size}`);
console.log(`\nMISSING secrets (${missingSecrets.length}):`);
for (const n of missingSecrets) console.log(`  ${n}`);
console.log(`\nMISSING variables (${missingVariables.length}):`);
for (const n of missingVariables) console.log(`  ${n}`);
console.log(`\nPresent in the store but not in the contract (${unusedSecrets.length}) — add or remove:`);
for (const n of unusedSecrets) console.log(`  ${n}`);

process.exit(missingSecrets.length > 0 || missingVariables.length > 0 ? 1 : 0);
