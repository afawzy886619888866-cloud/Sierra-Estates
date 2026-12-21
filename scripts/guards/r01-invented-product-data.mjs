/**
 * R1 — no invented data on a product surface (RULES.md).
 *
 * A screen or an API response may only carry rows that exist. An array named
 * SAMPLE_/DEMO_/MOCK_/CURATED_ in product code, a `mockMode: true` response, or
 * a product import from a fixtures folder is how invented rows reach a person.
 */
import { lineOf, main, productCode, readText, isEntrypoint, matches } from './lib.mjs';

export const id = 'r01-invented-product-data';
export const title = 'no invented rows on a product surface';

/** Arrays that exist to stand in for real data. */
const INVENTED_ARRAY =
  /\bconst\s+([A-Za-z0-9_]*(?:SAMPLE|DEMO|MOCK|FAKE|DUMMY|CURATED|PLACEHOLDER)[A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*\[/;
/** Responses that admit, in code, that they are not real. */
const MOCK_RESPONSE = /\b(mockMode|isMock|demoMode|useMockData)\s*:\s*true\b/;
/** Product code importing example rows. */
const FIXTURE_IMPORT = /from\s+['"][^'"]*\/fixtures?\//;

/** A comment can describe a pattern; it cannot put a row on a screen. */
function inComment(text, index) {
  const lineStart = text.lastIndexOf('\n', index) + 1;
  const lineEnd = text.indexOf('\n', index);
  const line = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  const before = line.slice(0, index - lineStart);
  if (before.includes('//')) return true;
  const trimmed = line.trimStart();
  return trimmed.startsWith('*') || trimmed.startsWith('/*');
}

export function check() {
  const violations = [];
  for (const file of productCode()) {
    const text = readText(file);
    for (const m of matches(text, INVENTED_ARRAY)) {
      if (inComment(text, m.index)) continue;
      violations.push({
        file,
        line: lineOf(text, m.index),
        why: `invented-data array ${m.groups[1]} can reach a product surface`,
      });
    }
    for (const m of matches(text, MOCK_RESPONSE)) {
      if (inComment(text, m.index)) continue;
      violations.push({ file, line: lineOf(text, m.index), why: `response marked as mock data (${m.text})` });
    }
    for (const m of matches(text, FIXTURE_IMPORT)) {
      if (inComment(text, m.index)) continue;
      violations.push({ file, line: lineOf(text, m.index), why: 'product code imports fixture data' });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
