#!/usr/bin/env node
/**
 * Sierra Estates — env-file check and setup (what the admin console's
 * "env check" and "env init" run on the PC).
 *
 * WHY. Every "it stopped working" on this machine has had the same first
 * question: is the file there, and is the key in it? Answering that used to
 * mean opening the files by hand. This answers it without ever printing a
 * value: a secret that reaches a console, a log or a screenshot is a secret
 * that has to be rotated.
 *
 *   node scripts/local/env-tool.mjs --check   # what exists, which keys are set
 *   node scripts/local/env-tool.mjs --init    # create the missing ones from examples
 *
 * --init never overwrites a file that exists and never writes a value it was
 * not given. It prints the path and the next step.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');

const BRIDGE = join(HERE, '.env.bridge');

const FILES = [
  {
    path: BRIDGE,
    example: null,
    what: 'the PC credential the runner and the heartbeat read (LOCAL_HEARTBEAT_KEY)',
  },
  {
    path: join(ROOT, 'infra', '.env'),
    example: join(ROOT, 'infra', '.env.example'),
    what: 'the Docker stacks: runner API key, Supabase URL and service key, gateway keys',
  },
  {
    path: join(ROOT, '.env'),
    example: join(ROOT, '.env.example'),
    what: 'workflow scripts at the repo root',
  },
  {
    path: join(ROOT, 'apps', 'sierra-estates-realty', '.env.local'),
    example: join(ROOT, 'apps', 'sierra-estates-realty', '.env.example'),
    what: 'the web app, for local development only',
  },
];

function rel(path) {
  return path.replace(ROOT, '').replace(/^[\\/]/, '');
}

/** Key names and whether each has a value. Never the value. */
function readKeys(path) {
  const text = readFileSync(path, 'utf8');
  const keys = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    const [, name, raw] = m;
    const value = raw.replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '');
    keys.push({ name, set: value.length > 0 });
  }
  return keys;
}

function check() {
  let problems = 0;
  for (const file of FILES) {
    if (!existsSync(file.path)) {
      problems += 1;
      console.log(`MISSING  ${rel(file.path)}`);
      console.log(`         ${file.what}`);
      if (file.example && existsSync(file.example)) {
        console.log(`         can be created from ${rel(file.example)} — run: env init`);
      }
      continue;
    }
    let keys;
    try {
      keys = readKeys(file.path);
    } catch (err) {
      problems += 1;
      console.log(`UNREADABLE  ${rel(file.path)}: ${err?.message || err}`);
      continue;
    }
    const empty = keys.filter((k) => !k.set).map((k) => k.name);
    console.log(`OK       ${rel(file.path)} — ${keys.length} key(s)${empty.length ? `, ${empty.length} with no value` : ''}`);
    for (const k of keys) console.log(`           ${k.set ? 'set  ' : 'EMPTY'} ${k.name}`);
  }
  console.log('');
  console.log(
    problems === 0
      ? 'Everything the PC needs is present. No value was printed.'
      : `${problems} file(s) need attention. No value was printed.`,
  );
  return problems;
}

function init() {
  let made = 0;
  for (const file of FILES) {
    if (existsSync(file.path)) {
      console.log(`kept     ${rel(file.path)} (already there — nothing overwritten)`);
      continue;
    }
    if (file.example && existsSync(file.example)) {
      mkdirSync(dirname(file.path), { recursive: true });
      copyFileSync(file.example, file.path);
      made += 1;
      console.log(`created  ${rel(file.path)} from its example — fill the values in, then run: env check`);
      continue;
    }
    if (file.path === BRIDGE) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(
        file.path,
        [
          '# The PC credential. One line, no quotes:',
          '#   LOCAL_HEARTBEAT_KEY=<the value from the vault link>',
          '# Never commit this file. It is git-ignored.',
          '',
        ].join('\n'),
        'utf8',
      );
      made += 1;
      console.log(`created  ${rel(file.path)} — now paste LOCAL_HEARTBEAT_KEY into it (one line), then run: env check`);
      continue;
    }
    console.log(`skipped  ${rel(file.path)} (no example to copy)`);
  }
  console.log('');
  console.log(
    made === 0 ? 'Nothing to create. No value was printed or written.' : `${made} file(s) created. No value was printed.`,
  );
  return 0;
}

const wantInit = process.argv.includes('--init');
const wantCheck = process.argv.includes('--check');
if (!wantInit && !wantCheck) {
  console.log('usage: node scripts/local/env-tool.mjs --check | --init');
  process.exit(2);
}
const problems = wantInit ? init() : check();
process.exit(wantCheck && problems > 0 ? 1 : 0);
