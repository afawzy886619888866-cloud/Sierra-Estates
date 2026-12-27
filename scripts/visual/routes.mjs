#!/usr/bin/env node
/**
 * The public routes this app serves, read from the app directory rather than
 * from a list someone has to remember to update.
 *
 * A directory is a route when it holds a page.tsx. Route groups - (site),
 * (marketing) - do not appear in the URL; dynamic segments ([slug]) are skipped
 * because there is no URL to visit without a real id.
 */
import fs from 'node:fs';
import path from 'node:path';

const APP = process.env.APP_DIR || 'apps/sierra-estates-realty/app';

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'api' || entry.name.startsWith('_')) continue;
      walk(full, out);
    } else if (entry.name === 'page.tsx') {
      out.push(full);
    }
  }
}

export function routes(root = process.cwd()) {
  const appDir = path.join(root, APP);
  const files = [];
  walk(appDir, files);
  const seen = new Set();
  const list = [];
  for (const file of files) {
    const rel = path.relative(appDir, path.dirname(file));
    const segments = rel === '' ? [] : rel.split(path.sep);
    if (segments.some((s) => s.startsWith('['))) continue;
    const url = '/' + segments.filter((s) => !s.startsWith('(')).join('/');
    const route = url === '/' ? '/' : url.replace(/\/$/, '');
    if (seen.has(route)) continue;
    seen.add(route);
    list.push(route);
  }
  return list.sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const r of routes()) console.log(r);
}
