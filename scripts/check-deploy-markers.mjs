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

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const MARKERS = path.join(ROOT, '.github', 'deploy-markers.txt');
const ORIGIN = process.env.DEPLOY_ORIGIN || 'https://sierra-estates.net';
const STAMP = Date.now();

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

async function get(url) {
  const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

async function servedBytes(page) {
  const url = `${ORIGIN}${page}${page.includes('?') ? '&' : '?'}deploymarker=${STAMP}`;
  const html = await get(url);
  let css = '';
  for (const href of stylesheets(html)) {
    const abs = href.startsWith('http') ? href : `${ORIGIN}${href.startsWith('/') ? '' : '/'}${href}`;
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
    console.log('no .github/deploy-markers.txt: nothing to assert.');
    return 0;
  }
  const entries = parse(fs.readFileSync(MARKERS, 'utf8'));
  if (entries.length === 0) {
    console.log('no markers listed: nothing to assert.');
    return 0;
  }

  const cache = new Map();
  const missing = [];
  for (const entry of entries) {
    if (entry.bad) {
      missing.push(`${entry.page}: malformed line (expected "<path>|<marker>")`);
      continue;
    }
    if (!cache.has(entry.page)) cache.set(entry.page, await servedBytes(entry.page));
    const { html, css } = cache.get(entry.page);
    const found = html.includes(entry.marker) || css.includes(entry.marker);
    console.log(`${found ? 'FOUND' : 'MISSING'}  ${entry.page}  ${entry.marker}`);
    if (!found) missing.push(`${entry.page}: "${entry.marker}" is not in the served HTML or CSS`);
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
