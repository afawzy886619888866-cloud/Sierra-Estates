/**
 * R72 — a listing prints when it went live, on the card as well as on the page.
 *
 * The failure this holds: on 2026-12-25 the unit page printed "Listed 11 Dec
 * 2026" / "أُضيفت ١١ ديسمبر ٢٠٢٦" and the card on /properties printed nothing,
 * so a buyer could not tell a listing put up last week from one put up in
 * September until they opened it. The data was already on the page's props;
 * it was a rendering gap. Property Finder, Bayut and Rightmove all print the
 * date, and the 30-day freshness rule only means something to a visitor if the
 * age is visible where they are choosing.
 *
 * The guard is deliberately about the contract, not the markup: the card must
 * take both dates from `listingDateLabels`, render the line, and not format a
 * date of its own. Two phrasings for one fact is how a card and its own page
 * start disagreeing.
 */
import { readText, lineOf } from './lib.mjs';

export const id = 'r72-listing-date-on-card';
export const title = 'a listing card prints when the ad went live, through the one helper that owns the wording';

const CARD = 'apps/sierra-estates-realty/app/(en)/(site)/properties/PropertiesView.tsx';
const HELPER = 'apps/sierra-estates-realty/lib/inventory/freshness.ts';
const STYLES = 'apps/sierra-estates-realty/app/site-styles/available-units.css';

export function check() {
  const violations = [];
  const card = readText(CARD);
  const helper = readText(HELPER);

  // The helper is the one home of the wording. Without it the card and the
  // unit page each grow their own format and start disagreeing about the same
  // fact.
  if (!/export function listingDateLabels\s*\(/.test(helper)) {
    violations.push({
      file: HELPER,
      line: lineOf(helper, helper.indexOf('export function listingDateLabels')),
      why: 'listingDateLabels is gone; the card and the unit page would each grow their own date wording',
    });
  }

  if (!/from '@\/lib\/inventory\/freshness'/.test(card) || !/\blistingDateLabels\b/.test(card)) {
    violations.push({
      file: CARD,
      line: 1,
      why: 'the card does not import listingDateLabels from lib/inventory/freshness, so a visitor cannot tell a new ad from a September one until they open it',
    });
  }

  const call = card.indexOf('listingDateLabels(');
  if (call === -1) {
    violations.push({
      file: CARD,
      line: 1,
      why: 'listingDateLabels is imported but never called, so the card still prints no date',
    });
  } else {
    // The two dates, from the row the card already holds. A call that passes
    // one of them is a card that prints "Listed" and never "Checked", which is
    // the half that tells a buyer somebody looked recently.
    const args = card.slice(call, call + 240);
    for (const field of ['publishedAt', 'reconfirmedAt']) {
      if (!new RegExp(`${field}\\s*:`).test(args)) {
        violations.push({
          file: CARD,
          line: lineOf(card, call),
          why: `the card calls listingDateLabels without ${field}, so that half of the date never reaches a visitor`,
        });
      }
    }
  }

  // Rendered, not merely computed: the line has to reach the card body.
  const rendered = card.indexOf('className="au-date"');
  if (rendered === -1) {
    violations.push({
      file: CARD,
      line: 1,
      why: 'the card computes the date and renders no line for it',
    });
  }

  // The class the line carries has to be styled where the card's other classes
  // live, or the style-coverage check finds a class no stylesheet defines and
  // the line renders as unstyled body text.
  const sheet = readText(STYLES);
  if (!/\.au-date\s*\{/.test(sheet)) {
    violations.push({
      file: STYLES,
      line: 1,
      why: 'the card prints an au-date line but available-units.css defines no .au-date rule, so the line carries a class nothing styles',
    });
  }

  // One formatter. A local `new Date()` or `toLocaleDateString` here is the
  // start of a second wording that drifts from the helper's.
  for (const pattern of [/toLocaleDateString\(/, /new Date\(/]) {
    const hit = card.search(pattern);
    if (hit !== -1) {
      violations.push({
        file: CARD,
        line: lineOf(card, hit),
        why: 'the card formats a date itself instead of using listingDateLabels, so the card and the unit page can disagree about the same fact',
      });
    }
  }

  return violations;
}
