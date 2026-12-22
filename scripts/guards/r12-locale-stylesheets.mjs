/**
 * R12 — a locale tree must not silently fall behind its sibling (RULES.md).
 *
 * The failure: every /ar page rendered a white-on-white header because
 * app/ar/layout.tsx loaded two stylesheets while app/(site)/layout.tsx loaded
 * seven, and the dark header gradient came from one the Arabic tree never
 * loaded. Nobody noticed until the navigation was unreadable.
 *
 * The rule: the Arabic tree loads every stylesheet the English tree loads, or
 * the difference is declared here with the reason it is safe. A stylesheet
 * added to one tree and not the other fails this guard.
 */
import { main, readText, isEntrypoint } from './lib.mjs';

export const id = 'r12-locale-stylesheets';
export const title = 'the Arabic tree loads what the site tree loads, or the gap is declared';

const SITE = 'apps/sierra-estates-realty/app/(en)/(site)/layout.tsx';
const AR = 'apps/sierra-estates-realty/app/(ar)/ar/layout.tsx';

/** Gaps that exist today, with the reason each is safe to leave open. */
const DECLARED_GAPS = new Map([
  ['quiet-system.css', 'console chrome only; the Arabic tree has no console screens'],
  ['base44-theme.css', 'also repaints the hero from navy to a light gradient — a look change, not a repair (commit 4575b2a8d)'],
  ['smart-filter-theme.css', 'filter bar styling that has not been checked in RTL'],
  ['premium.css', 'premium blocks that the Arabic tree does not render yet'],
]);

function stylesheets(file) {
  const text = readText(file);
  const out = new Set();
  for (const m of text.matchAll(/import\s+['"][^'"]*\/([^/'"]+\.css)['"]/g)) out.add(m[1]);
  return out;
}

export function check() {
  const site = stylesheets(SITE);
  const ar = stylesheets(AR);
  const violations = [];

  for (const css of site) {
    if (ar.has(css)) continue;
    if (DECLARED_GAPS.has(css)) continue;
    violations.push({ file: AR, line: 1, why: `${SITE} loads ${css} and the Arabic tree does not` });
  }
  for (const css of DECLARED_GAPS.keys()) {
    if (!site.has(css) || ar.has(css)) {
      violations.push({ file: AR, line: 1, why: `${css} is declared as a gap but is no longer one — update R12` });
    }
  }
  for (const css of ar) {
    if (!site.has(css)) {
      violations.push({ file: SITE, line: 1, why: `the Arabic tree loads ${css} and the site tree does not` });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
