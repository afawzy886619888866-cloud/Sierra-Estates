/**
 * R16 — area resolution for the research sweep.
 *
 * WHY THIS EXISTS. Gate 3 threw away every unit the sweep found. The gate asked
 * `knownAreas.has(finding.area)`, an exact string comparison, while the model
 * writes the address the way the page writes it:
 *   "بالم هيلز قطامية اكستينشن, التجمع الخامس, مدينة القاهرة الجديدة, القاهرة"
 * Nothing in the compounds table is that string, so a real unit in the area he
 * named first was dropped after we had already paid to find it. Measured on
 * 2026-12-22 against two live owner-units pages: 0 of 6 findings survived gate 3
 * before this module, and the strings were correct.
 *
 * WHAT IT DOES NOT DO. It does not invent places. A segment that matches
 * nothing returns null, and the gate still refuses it. Precision matters more
 * than recall here: a unit filed under the wrong compound is worse than a unit
 * we did not file.
 *
 * The alias table below is evidence, not guesswork: every Arabic key in it came
 * out of a page the sweep actually read (Property Finder 5th Settlement, New
 * Cairo and Sheikh Zayed, 22 Dec 2026). Add to it from a page, never from
 * imagination.
 *
 * No imports on purpose: this runs in the Cloudflare Worker and in GitHub
 * Actions, and the Worker isolate has a 10 ms CPU budget.
 */

export interface AreaMatch {
  /** A name that exists in the caller's known list, copied exactly. */
  canonical: string;
  via: 'exact' | 'alias' | 'fuzzy';
  /** 1 for exact, 0.95 for alias, the dice coefficient for fuzzy. */
  score: number;
  /** The address segment that decided it. */
  segment: string;
}

/**
 * Arabic and Latin normalisation for place comparison: direction marks, tatweel,
 * diacritics and Arabic-Indic digits out; alef/ya/ta-marbuta variants unified;
 * everything that is not a letter or a digit collapsed to one space.
 */
export function normalizePlace(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[\u064b-\u0652\u0670]/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\u06f0-\u06f9]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Drop a leading Arabic article from every word: "البنفسج" -> "بنفسج". */
export function stripArticles(normalized: string): string {
  return normalized
    .split(' ')
    .map((w) => (w.startsWith('ال') && w.length > 3 ? w.slice(2) : w))
    .join(' ');
}

/** Split an address into its parts. Listings write the specific part first. */
export function addressParts(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split(/[,،/|\\•·–—]|\s-\s/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Dice coefficient over character bigrams, 0..1. */
function dice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = (s: string): Map<string, number> => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i += 1) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const A = grams(a);
  const B = grams(b);
  let hit = 0;
  let total = 0;
  for (const [g, n] of A) {
    total += n;
    const m = B.get(g);
    if (m) hit += Math.min(n, m);
  }
  for (const [, n] of B) total += n;
  return total === 0 ? 0 : (2 * hit) / total;
}

/** alias (as written on a real page) -> the canonical name we use. */
const RAW_ALIASES: Record<string, string> = {
  'بالم هيلز': 'Palm Hills New Cairo',
  'بالم هيلز نيو كايرو': 'Palm Hills New Cairo',
  'palm hills': 'Palm Hills New Cairo',
  'لايك فيو': 'Lake View Residence',
  'ليك فيو': 'Lake View Residence',
  'lake view': 'Lake View Residence',
  'تاج سيتي': 'Taj City',
  'taj city': 'Taj City',
  'فيليت': 'Villette',
  'سوديك فيليت': 'Sodic Villette',
  'كايرو فيستيفال': 'Cairo Festival City',
  'فيستيفال ليفينج': 'Cairo Festival City',
  'مدينه الرحاب': 'El Rehab City',
  'الرحاب': 'Al Rehab',
  'rehab': 'Al Rehab',
  'ماونتن فيو هايد بارك': 'Mountain View Hyde Park',
  'ماونتن فيو': 'Mountain View iCity',
  'جاليريا مون فالي': 'Galleria Moon Valley',
  'جاليريا': 'Galleria Moon Valley',
  'الاندلس': 'Al Andalus (New Cairo)',
  'المراسم': 'El Marasem Fifth Square',
  'فيفث سكوير': 'Fifth Square',
  'ميفيدا': 'Mivida',
  'مدينتي': 'Madinaty',
  'ايست تاون': 'Eastown',
  'هايد بارك': 'Hyde Park',
  'قطاميه هايتس': 'Katameya Heights',
  'قطاميه ديونز': 'Katameya Dunes',
  'سوان ليك': 'Swan Lake',
  'سراي': 'Sarai',
  'مدينه المستقبل': 'Mostakbal City',
  'التجمع الاول': 'First Settlement / North Axis',
  'التجمع الخامس': 'التجمع الخامس',
  'القاهره الجديده': 'القاهرة الجديدة',
  'مدينه القاهره الجديده': 'القاهرة الجديدة',
  'جنوب الاكايميه': 'South Academy (New Cairo)',
  'الشيخ زايد': 'الشيخ زايد',
};

const ALIASES = Object.entries(RAW_ALIASES)
  .map(([key, target]) => ({
    key: normalizePlace(key),
    keyStripped: stripArticles(normalizePlace(key)),
    target,
  }))
  .sort((a, b) => b.key.length - a.key.length);

/** Index the places we hold, with and without the Arabic article. */
export function buildAreaIndex(known: Iterable<string>): Map<string, string> {
  const index = new Map<string, string>();
  for (const name of known) {
    if (!name) continue;
    const n = normalizePlace(name);
    if (!n) continue;
    if (!index.has(n)) index.set(n, name);
    const s = stripArticles(n);
    if (!index.has(s)) index.set(s, name);
  }
  return index;
}

/**
 * Resolve a raw area string onto a place we hold.
 * Returns null when no part of the string names one.
 */
export function resolveArea(
  raw: string | null | undefined,
  known: Iterable<string> | Map<string, string>,
): AreaMatch | null {
  const index = known instanceof Map ? known : buildAreaIndex(known);
  const parts = addressParts(raw);
  const found: Array<AreaMatch & { rank: number }> = [];

  for (let i = 0; i < parts.length; i += 1) {
    const n = normalizePlace(parts[i]);
    if (!n) continue;
    const s = stripArticles(n);

    const exact = index.get(n) ?? index.get(s);
    if (exact) {
      found.push({ canonical: exact, via: 'exact', score: 1, segment: parts[i], rank: i });
      continue;
    }

    let aliasHit: (typeof ALIASES)[number] | null = null;
    for (const a of ALIASES) {
      if (s.includes(a.keyStripped) || n.includes(a.key)) {
        aliasHit = a;
        break;
      }
    }
    if (aliasHit) {
      const t = normalizePlace(aliasHit.target);
      const hit = index.get(t) ?? index.get(stripArticles(t));
      if (hit) {
        found.push({ canonical: hit, via: 'alias', score: 0.95, segment: parts[i], rank: i });
        continue;
      }
    }

    let best: (AreaMatch & { rank: number }) | null = null;
    for (const [k, name] of index) {
      if (k.length < 4) continue;
      const score = dice(s, k);
      if (score >= 0.86 && (!best || score > best.score)) {
        best = { canonical: name, via: 'fuzzy', score, segment: parts[i], rank: i };
      }
    }
    if (best) found.push(best);
  }

  if (found.length === 0) return null;
  // The address is written specific-first, so the earliest resolved part wins.
  found.sort((a, b) => a.rank - b.rank || b.score - a.score);
  const top = found[0];
  return { canonical: top.canonical, via: top.via, score: top.score, segment: top.segment };
}
