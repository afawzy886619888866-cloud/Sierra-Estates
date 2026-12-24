#!/usr/bin/env node
/**
 * Assert that a deployed change is actually in the bytes the browser receives.
 *
 * Why this exists (2026-12-22). Twice in one night a CSS change merged, its
 * deploy reported success, and production did not serve it — while older CSS
 * from the same file was served fine. "The deploy is green" had stopped meaning
 * "the change is on the site", and nothing said so.
 *
 * The contract is deliberately small. `.github/deploy-markers.txt` holds one
 * line per assertion:
 *
 *     /ar|se-active-home
 *
 * path is a path on the deployed site, marker is a string the change adds to
 * what the browser receives. The check fetches the page, follows the stylesheets
 * it links, and looks for the marker in the HTML and the CSS together. A marker
 * a change cannot find in the served bytes is a deploy that did not ship it.
 *
 * A change supplies its own marker in its own pull request. No marker, no proof.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARKERS = path.join(ROOT, '.github', 'deploy-markers.txt');
const ORIGIN = process.env.DEPLOY_ORIGIN || 'https://sierra-estates.net';
// A second vantage point on the same Worker. The zone can answer a WAF challenge
// (403) or a 1102 while workers.dev answers normally, and a check that reads a
// challenge page would call a healthy deploy broken — or, worse, pass on the
// challenge page's bytes. When the origin does not give us the page, this is
// tried, and the log says which vantage point proved the bytes.
const FALLBACK = process.env.DEPLOY_FALLBACK_ORIGIN || 'https://sierra-estates.a-fawzy886619888866.workers.dev';
const STAMP = Date.now();

class Unverifiable extends Error {}

function parse(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    // A comment is a line that starts with '#'. A '#' inside a marker is part of
    // the marker: `--cr-gold:#E9C176` is a CSS custom property, not a comment.
    if (!line || line.startsWith('#')) continue;
    const [page, ...rest] = line.split('|');
    const marker = rest.join('|').trim();
    if (!page || !marker) {
      out.push({ page: page || '(no path)', marker: marker || '(no marker)', bad: true });
      continue;
    }
    out.push({ page: page.trim(), marker });
  }
  return out;
}

function stylesheets(html) {
  const hrefs = [];
  const re = /<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi;
  for (const tag of html.match(re) || []) {
    const href = /href=["']([^"']+)["']/i.exec(tag);
    if (href) hrefs.push(href[1]);
  }
  return hrefs;
}

// A fetch that cannot hang forever. Without a timeout the step sits until the
// runner's own limit, and a red that arrives 20 minutes later for a slow socket
// teaches people to ignore red.
const FETCH_TIMEOUT_MS = Number(process.env.DEPLOY_MARKER_TIMEOUT_MS || 20000);

async function getOnce(url) {
  const res = await fetch(url, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

/** Three attempts, because one dropped connection is not a missing marker. */
async function get(url) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await getOnce(url);
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  throw lastErr;
}

async function servedBytes(page) {
  const query = `${page.includes('?') ? '&' : '?'}deploymarker=${STAMP}`;
  let html = '';
  let origin = ORIGIN;
  try {
    html = await get(`${ORIGIN}${page}${query}`);
  } catch (err) {
    console.log(`  ${ORIGIN} did not answer for ${page} (${err.message}); trying ${FALLBACK}`);
    try {
      html = await get(`${FALLBACK}${page}${query}`);
    } catch (err2) {
      // Neither vantage point could read the page. That is NOT a missing marker:
      // nothing was asserted. It still fails, because unverified is not a pass,
      // but it says which of the two happened so the red is actionable.
      throw new Unverifiable(`${page}: neither ${ORIGIN} nor ${FALLBACK} could serve it (${err.message}; ${err2.message})`);
    }
    origin = FALLBACK;
    console.log(`  read ${page} from ${FALLBACK} - the zone did not serve it, this is the same Worker`);
  }
  let css = '';
  for (const href of stylesheets(html)) {
    const abs = href.startsWith('http') ? href : `${origin}${href.startsWith('/') ? '' : '/'}${href}`;
    try {
      css += `\n/* ${abs} */\n${await get(abs)}`;
    } catch (err) {
      console.log(`  could not read ${abs}: ${err.message}`);
    }
  }
  return { html, css };
}

async function main() {
  if (!fs.existsSync(MARKERS)) {
    console.log('::notice::deploy marker check skipped - there is no .github/deploy-markers.txt, so nothing was asserted about what the site serves');
    return 0;
  }
  const entries = parse(fs.readFileSync(MARKERS, 'utf8'));
  if (entries.length === 0) {
    console.log('::notice::deploy marker check skipped - .github/deploy-markers.txt lists no markers, so nothing was asserted about what the site serves');
    return 0;
  }

  const cache = new Map();
  const missing = [];
  const unverified = [];
  for (const entry of entries) {
    if (entry.bad) {
      missing.push(`${entry.page}: malformed line (expected "<path>|<marker>")`);
      continue;
    }
    if (!cache.has(entry.page)) {
      try {
        cache.set(entry.page, await servedBytes(entry.page));
      } catch (err) {
        if (err instanceof Unverifiable) {
          unverified.push(err.message);
          continue;
        }
        throw err;
      }
    }
    const { html, css } = cache.get(entry.page);
    const found = html.includes(entry.marker) || css.includes(entry.marker);
    console.log(`${found ? 'FOUND' : 'MISSING'}  ${entry.page}  ${entry.marker}`);
    if (!found) missing.push(`${entry.page}: "${entry.marker}" is not in the served HTML or CSS`);
  }

  if (unverified.length) {
    console.error('\nNothing was asserted about these pages: they could not be read from either vantage point.');
    for (const line of unverified) console.error(`  - ${line}`);
    console.error('\n::error::could not read the deployed page - unverified is not a pass, and this is not a missing marker');
    return 1;
  }

  if (missing.length) {
    console.error('\nThe deploy is green but these changes are not on the site:');
    for (const line of missing) console.error(`  - ${line}`);
    console.error('\n::error::a deployed change is not in the served bytes - see the list above');
    return 1;
  }
  console.log(`\nall ${entries.length} marker(s) present in the served bytes.`);
  return 0;
}

process.exitCode = await main();
