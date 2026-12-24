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

/**
 * A price written into product code as a literal (RULES.md R1, added 2026-12-22
 * after `const FEATURED_PRICE = 5000000` passed every guard). A price on a
 * product surface is read from the row it belongs to; a literal is a number
 * nobody quoted.
 */
const PRICE_LITERAL =
  /\b(?:const|let|var)\s+([A-Za-z0-9_]*(?:PRICE|COST|AMOUNT|RENT|EGP)[A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(\d[\d_]{4,})\b/;

/**
 * Price-named constants that are a boundary rather than a price, with the reason.
 * Same shape as r02's declared lines: adding one is a decision someone can read.
 */
const DECLARED_PRICE_CONSTANTS = new Map([
  ['SALE_FLOOR_EGP', 'the sanity band in packages/db/lib/price-sanity.ts: a floor a price must clear, not a price'],
  ['RENT_CEILING_EGP', 'the sanity band in packages/db/lib/price-sanity.ts: a ceiling, not a price'],
  ['SALE_PRICE_FLOOR_EGP', 'a feed floor: below it a sale price is not publishable, not a price'],
  ['RENT_PRICE_CEILING_EGP', 'a sheet-import ceiling: above it a monthly rent is a sale price, not a price'],
  ['RENT_RESALE_THRESHOLD_EGP', 'a sheet-import threshold between rent and resale, not a price'],
  ['RENT_SCALE_CEILING', 'a boundary in lib/server/properties-query.ts: a price below it is rent-scale, so a sale label on such a row is the defect this names. It is a threshold, not a price, and the page says how many rows it reclassified'],
  ['PRICE_PER_SQM_CEILING_EGP', 'a grid ceiling for a price per square metre, not a price'],
  ['PRICE_GATE_CEILING_EGP', 'a publication gate ceiling, not a price'],
  ['DEFAULT_PRICE', 'a documented default for an ABSENT input in the ROI calculator, with the contract stated in the file: absent falls back, present is used as given'],
  ['DEFAULT_MONTHLY_RENT', 'the same documented default, for rent, in the ROI calculator'],
]);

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
    for (const m of matches(text, PRICE_LITERAL)) {
      if (inComment(text, m.index)) continue;
      if (DECLARED_PRICE_CONSTANTS.has(m.groups[1])) continue;
      violations.push({
        file,
        line: lineOf(text, m.index),
        why: `price literal in ${m.groups[1]} (${m.groups[2]}): a price on a product surface is read from the row, or declared here with a reason`,
      });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
