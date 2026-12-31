#!/usr/bin/env node
/*
  ASSERT THE STATION'S PALETTE CAN ACTUALLY WIN

  Written 2026-12-24, after two palette patches (#1014, #1020) merged green and
  changed nothing on screen. The station's tokens sat under
  `.iq-six-content .iq-root` (0,2,0) while the clay dark theme sets the same
  `--iq-*` names on `html[data-clay='on'][data-theme='dark'] .iq-root` (0,3,1).
  A stylesheet that loses on specificity fails silently and looks exactly like
  one that was never written, so a comment claiming the file exists proves
  nothing. This check fails when the cascade context is missing.

  Two parts, because each catches what the other cannot:

    node scripts/assert-station-palette.mjs
        static: every rule in whatsapp-identity.css that sets an --iq-* token
        must also carry the `html[data-clay='on']` context. Runs anywhere, no
        browser, no session - this is the one that belongs in CI.

    scripts/assert-station-palette.browser.js
        live: the computed values on the deployed page. The page sits behind
        the admin login, so an HTTP crawl of production reaches the login
        screen and proves nothing; it has to run in a signed-in tab. Paste it
        into the console on /admin/whatsapp, or run it with the cloud browser's
        execute-js. Last run 2026-12-24 19:33 EET on 2487156c: PASS on all four
        (--iq-bg #0a1930, --iq-gold #d6c388, panel #272952, QR frame #ffffff).

  Exit 0 = the palette can win. Exit 1 = it cannot, or the file is missing.
*/

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = join(HERE, '..', 'app', '(en)', 'admin', 'whatsapp', 'whatsapp-identity.css');
const CONTEXT = "html[data-clay='on']";
const EXPECT = { '--iq-bg': '#0a1930', '--iq-gold': '#d6c388' };

const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function rules(css) {
  const text = strip(css);
  const out = [];
  let depth = 0, start = 0, preludeEnd = -1;
  for (let k = 0; k < text.length; k++) {
    if (text[k] === '{') { if (depth === 0) preludeEnd = k; depth++; }
    else if (text[k] === '}') {
      depth--;
      if (depth === 0) {
        const sel = text.slice(start, preludeEnd).trim();
        const body = text.slice(preludeEnd + 1, k);
        if (sel && !sel.startsWith('@')) out.push({ sel, body });
        start = k + 1;
      }
    }
  }
  return out;
}

const norm = (v) => v.trim().toLowerCase().replace(/\s+/g, '');

let css;
try { css = await readFile(FILE, 'utf8'); }
catch { console.error(`FAIL cannot read ${FILE}`); process.exit(1); }

const parsed = rules(css);
if (!parsed.length) { console.error('FAIL no rules parsed - the file changed shape, fix the check'); process.exit(1); }

let failed = false;
const offenders = [];
const tokens = {};

for (const rule of parsed) {
  const sets = [...rule.body.matchAll(/(--iq-[\w-]+)\s*:\s*([^;]+)/g)];
  if (!sets.length) continue;
  for (const [, name, value] of sets) {
    if (!(name in tokens)) tokens[name] = [];
    tokens[name].push({ sel: rule.sel, value: norm(value) });
  }
  const selectors = rule.sel.split(',').map((s) => s.trim());
  // One selector in the list carrying the clay context is enough: the bare
  // sibling only takes over on a page rendered without the attribute, and the
  // declarations are identical, so it cannot change the outcome there.
  const guarded = selectors.some((s) => s.includes(CONTEXT));
  if (!guarded) offenders.push(rule.sel.replace(/\s+/g, ' '));
}

if (offenders.length) {
  failed = true;
  console.error(`FAIL ${offenders.length} rule(s) set --iq-* tokens without the ${CONTEXT} context, so the clay theme outranks them:`);
  for (const sel of offenders) console.error(`     ${sel}`);
}

for (const [name, want] of Object.entries(EXPECT)) {
  const cands = tokens[name];
  if (!cands) { console.error(`FAIL ${name} is never set in this file`); failed = true; continue; }
  const guarded = cands.filter((c) => c.sel.includes(CONTEXT));
  if (!guarded.length) { console.error(`FAIL ${name} is only set without the clay context`); failed = true; continue; }
  const bad = guarded.filter((c) => c.value !== want);
  if (bad.length) { console.error(`FAIL ${name} guarded value is ${bad[0].value}, want ${want}`); failed = true; continue; }
  console.log(`PASS ${name} = ${want} under ${CONTEXT}`);
}

if (failed) { console.error('FAIL the station palette cannot win the cascade as written'); process.exit(1); }
console.log(`PASS ${parsed.length} rules, every --iq-* token guarded by the clay context`);
