/**
 * R59 — a link rendered on a language route keeps that route's prefix.
 *
 * The failure (2026-12-31). /ar/properties renders the same component as
 * /properties, and that component built its links from a hardcoded
 * `/properties`: the pager's "next page" and every filter change sent an Arabic
 * reader to the English site. The regression watch only caught it because it
 * compares one deploy against the previous one; the first run after the change
 * was the first time anyone looked.
 *
 * The rule: a file reachable from an /ar page must not build an internal link
 * from a bare site path. It takes the path from the route it is mounted on, so
 * one component can serve both languages and neither can drag the other across.
 *
 * What it can see: static link targets - `href="/properties..."`, a template
 * literal that starts with a bare path, and `router.push('/properties')`. What
 * it cannot see: a path assembled at runtime from pieces, or a link built in a
 * component it did not resolve. It is a floor, not a proof.
 */
import fs from 'node:fs';
import path from 'node:path';
import { trackedFiles, readText, lineOf, isTestPath } from './lib.mjs';

export const id = 'r59';
export const title = 'a link on a language route keeps the language prefix';

const APP = 'apps/sierra-estates-realty';

/** Site paths a link can point at. `/u/<code>` is a unit page, the rest are pages. */
const ROUTES = ['properties', 'compounds', 'atlas', 'invest', 'careers', 'list-property', 'admin', 'u'];

/** A bare internal path in a link position, which on /ar is the bug. */
export function bareLinkPaths(text) {
  const out = [];
  const routeAlt = ROUTES.join('|');
  const patterns = [
    // href="/properties", href={'/properties'}, href={`/properties`}
    new RegExp(`href=\\s*["'\`{]+\\s*/(?:${routeAlt})\\b`, 'g'),
    // a template literal used as a link target: `/properties?${query}`
    new RegExp('`\\s*/(?:' + routeAlt + ')\\b[^`]*`', 'g'),
    // router.push('/properties'), router.replace('/properties?...')
    new RegExp(`router\\.(?:push|replace)\\(\\s*["'\`]/\\s*(?:${routeAlt})\\b`, 'g'),
  ];
  // A bare path handed to a helper that adds the language prefix is not a bug:
  // HomePage's `localizedHref(path, isAr)` exists for exactly that, and flagging
  // its argument would punish the fix instead of the fault.
  const LOCALIZING = /(localizedHref|localized|withLocale|localeHref)\(/;
  for (const re of patterns) {
    for (const match of text.matchAll(re)) {
      const index = match.index ?? 0;
      // the same line, before the hit: an argument to a localizing helper
      const lineStart = text.lastIndexOf('\n', index) + 1;
      if (LOCALIZING.test(text.slice(lineStart, index))) continue;
      out.push({ index, text: match[0] });
    }
  }
  return out;
}

/** Resolve one import specifier to a tracked source file, or null. */
function resolveImport(spec, fromFile, files) {
  const tryPaths = [];
  if (spec.startsWith('@/')) tryPaths.push(`${APP}/${spec.slice(2)}`);
  else if (spec.startsWith('.')) tryPaths.push(path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec)));
  const suffixes = ['', '.tsx', '.ts', '/index.tsx', '/index.ts'];
  for (const base of tryPaths) {
    for (const suffix of suffixes) {
      const candidate = `${base}${suffix}`;
      if (files.has(candidate)) return candidate;
    }
  }
  return null;
}

/** Every file a page reaches through local imports, to a bounded depth. */
function reachableFrom(entry, files, depth = 3) {
  const seen = new Set([entry]);
  let frontier = [entry];
  for (let level = 0; level < depth; level += 1) {
    const next = [];
    for (const file of frontier) {
      const text = readText(file);
      for (const match of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const resolved = resolveImport(match[1], file, files);
        if (resolved && !seen.has(resolved)) {
          seen.add(resolved);
          next.push(resolved);
        }
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  return [...seen];
}

export function check() {
  const violations = [];
  const files = new Set(trackedFiles());
  const arPages = [...files].filter(
    (file) => file.startsWith(`${APP}/app/(ar)/ar/`) && /\/page\.tsx$/.test(file),
  );

  for (const page of arPages) {
    for (const file of reachableFrom(page, files)) {
      if (isTestPath(file)) continue;
      const text = readText(file);
      for (const hit of bareLinkPaths(text)) {
        violations.push({
          file,
          line: lineOf(text, hit.index),
          why: `a bare internal link on an Arabic route: ${hit.text}. It is reachable from ${page}, so it must take the path from the route it is mounted on.`,
        });
      }
    }
  }
  return violations;
}
