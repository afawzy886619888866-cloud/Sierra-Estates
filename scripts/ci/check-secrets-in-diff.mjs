#!/usr/bin/env node
/**
 * Sierra Estates — the secrets guard.
 *
 * Fails a pull request that puts a credential into the repository, in either of
 * the two ways it happens:
 *
 *   1. a real env or secrets file is added or changed (.env, .env.production,
 *      secrets.json, service-account-*.json, a .pem, ...). Templates
 *      (.env.example, *.sample, *.template) are the only env files allowed;
 *   2. any changed file gains a line whose value looks like a live credential:
 *      a private key block, a GitHub/Stripe/SendGrid/Slack/Resend token, an AWS
 *      key id, a Supabase personal access token, a Telegram bot token, or a
 *      Postgres URL with a password in it.
 *
 * A value that reads as a placeholder ("your-...", "xxx", "changeme", "<...>",
 * "${VAR}", an empty value) is not a secret and does not fail.
 *
 *   node scripts/ci/check-secrets-in-diff.mjs --base <sha> --head <sha>
 *
 * Exits 1 with one line per finding, naming the file and the line number. The
 * value itself is never printed: a check that echoes the secret writes it into
 * the build log, which is the leak it was meant to stop.
 */

import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? null : args[i + 1];
};

const base = arg('base') || process.env.BASE_SHA;
const head = arg('head') || process.env.HEAD_SHA || 'HEAD';

if (!base) {
  console.error('usage: node scripts/ci/check-secrets-in-diff.mjs --base <sha> [--head <sha>]');
  process.exit(2);
}

const git = (argv) => execFileSync('git', argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/* ── what counts as an env or secrets file ─────────────────────────────────── */

const TEMPLATE = /(\.example|\.sample|\.template|\.dist|\.tpl)$/i;

const SECRET_FILE_RULES = [
  { name: 'an env file', test: (b) => b === '.env' || b.startsWith('.env.') || b.endsWith('.env') },
  // A secrets file is named like one: secrets.env, secrets.yml, .secrets.json,
  // foo-secrets.json. A workflow ABOUT secrets (secrets-guard.yml) is not one,
  // and the first version of this check failed the pull request that added it.
  { name: 'a secrets file', test: (b) => /(^|[.\-_])secrets?\.(env|json|ya?ml|txt|ini|conf)$/i.test(b) || /\.secrets\./i.test(b) },
  { name: 'a credentials file', test: (b) => /^(credentials|service-account|service_account|google-credentials)[^/]*\.json$/i.test(b) },
  { name: 'a key file', test: (b) => /\.(pem|key|p12|pfx|jks|keystore)$/i.test(b) },
  { name: 'an ssh private key', test: (b) => /^id_(rsa|dsa|ecdsa|ed25519)$/.test(b) },
];

function secretFilePath(path) {
  const base = path.split('/').pop();
  if (TEMPLATE.test(base)) return null;
  for (const rule of SECRET_FILE_RULES) {
    if (rule.test(base)) return rule.name;
  }
  return null;
}

/**
 * Is this path an env or secrets file at all, template included?
 *
 * Templates are allowed to exist, but they are the one file a careless hand
 * pastes a real value into, so the value rules apply to them too: the suffix is
 * stripped and the path is tested again.
 */
function envLike(path) {
  const base = path.split('/').pop();
  const stripped = base.replace(TEMPLATE, '');
  return SECRET_FILE_RULES.some((rule) => rule.test(base) || rule.test(stripped));
}

/* ── what counts as a live value ───────────────────────────────────────────── */

const PLACEHOLDER = /(your[-_ ]|xxx+|change[-_ ]?me|changeme|placeholder|example\.com|<[^>]{0,40}>|\$\{[^}]+\}|redact|replace[-_ ]?me|dummy|fake|todo|not[-_ ]?a[-_ ]?real|\bnull\b|^["']{0,2}$)/i;

/** A credential shape that is a secret wherever it appears. */
const ALWAYS = [
  { label: 'a private key block', re: /-----BEGIN [A-Z ]{0,20}PRIVATE KEY-----/ },
  { label: 'a GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { label: 'a GitHub fine-grained token', re: /\bgithub_pat_[A-Za-z0-9_]{30,}/ },
  { label: 'a Stripe live key', re: /\bsk_live_[A-Za-z0-9]{16,}/ },
  { label: 'an OpenAI key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/ },
  { label: 'a SendGrid key', re: /\bSG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/ },
  { label: 'a Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { label: 'a Resend key', re: /\bre_[A-Za-z0-9]{24,}/ },
  { label: 'an AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'a Supabase personal access token', re: /\bsbp_[0-9a-f]{40}\b/ },
  { label: 'a Telegram bot token', re: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/ },
  { label: 'a Postgres URL with a password', re: /postgres(?:ql)?:\/\/[^\s:"'<>`]+:[^\s"'@<>`]{6,}@/ },
  { label: 'an npm registry token', re: /_authToken\s*=\s*\S{10,}/ },
];

/** A credential shape that is only a secret inside an env or secrets file. */
const IN_SECRET_FILES = [
  { label: 'a Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: 'a Supabase JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  { label: 'a long value assigned to a secret-looking name', re: /^[A-Z0-9_]*(SECRET|TOKEN|KEY|PASSWORD|PASS|CREDENTIAL|PRIVATE)[A-Z0-9_]*\s*[:=]\s*["']?[A-Za-z0-9+/=_\-]{20,}/i },
];

const strip = (line) => line.replace(/^\s*[+-]/, '');

function classify(line, inSecretFile) {
  const value = strip(line);
  const hits = [];
  for (const rule of ALWAYS) {
    const m = rule.re.exec(value);
    if (m && !PLACEHOLDER.test(m[0])) hits.push(rule.label);
  }
  if (inSecretFile) {
    for (const rule of IN_SECRET_FILES) {
      const m = rule.re.exec(value);
      if (m && !PLACEHOLDER.test(m[0])) hits.push(rule.label);
    }
  }
  return hits;
}

/* ── the diff ──────────────────────────────────────────────────────────────── */

const status = git(['diff', '--name-status', '--no-renames', `${base}...${head}`])
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [code, path] = line.split('\t');
    return { code, path };
  });

const problems = [];
const notes = [];

for (const { code, path } of status) {
  const kind = secretFilePath(path);
  const deleted = code === 'D';
  if (kind && !deleted) {
    problems.push(`${path}: ${kind} is committed. Only templates (.env.example, *.sample) belong in the repo; the real file stays on the machine that needs it.`);
  }
}

const diff = git(['diff', '--unified=0', '--no-renames', `${base}...${head}`]);
let currentPath = null;
let inSecretFile = false;
let addedLineNo = 0;
let inHunk = false;

for (const raw of diff.split('\n')) {
  if (raw.startsWith('+++ ')) {
    currentPath = raw.slice(4).replace(/^b\//, '');
    inSecretFile = envLike(currentPath);
    inHunk = false;
    continue;
  }
  if (raw.startsWith('@@')) {
    const m = /\+(\d+)/.exec(raw);
    addedLineNo = m ? Number(m[1]) : 0;
    inHunk = true;
    continue;
  }
  if (!inHunk || !currentPath) continue;
  if (raw.startsWith('+')) {
    const hits = classify(raw, inSecretFile);
    for (const hit of hits) {
      problems.push(`${currentPath}:${addedLineNo}: ${hit} in an added line. Rotate it if it was real, then read it from the environment instead of the file.`);
    }
    addedLineNo += 1;
  } else if (raw.startsWith('-')) {
    // removed lines do not advance the new-file line number
  } else if (raw.startsWith(' ')) {
    addedLineNo += 1;
  }
}

/* ── report ────────────────────────────────────────────────────────────────── */

if (problems.length === 0) {
  notes.push(`checked ${status.length} changed file(s) against ${base.slice(0, 8)}...${head.slice(0, 8)}: no env or secrets file, no credential-shaped value.`);
  for (const note of notes) console.log(note);
  process.exit(0);
}

console.error(`\nThis pull request puts a credential in the repository. ${problems.length} finding(s):\n`);
for (const problem of problems) {
  console.error(`  - ${problem}`);
  // Also emit a workflow annotation, so it shows on the Files-changed view.
  const [where] = problem.split(': ');
  const [file, line] = where.split(':');
  console.error(`::error file=${file},line=${line}::${problem.replace(/\n/g, ' ')}`);
}
console.error('\nNothing was deleted and no history was rewritten. Read the value from the environment, keep the file out of the repo, and rotate anything that was real.\n');
process.exit(1);
