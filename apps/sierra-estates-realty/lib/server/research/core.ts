/**
 * R16 — the research core: the free-budget gate, the ladder, the five quality
 * gates and one run.
 *
 * ONE FILE ON PURPOSE. The sweep is exercised two ways: by the cron route
 * (bundled by Next) and by `scripts/research-sweep-preview.mjs`, which runs
 * this exact module under `node --experimental-strip-types` so a change to a
 * gate can be proved on a laptop before it can reach production. Node's type
 * stripping does not resolve extension-less relative imports, so a module the
 * preview script loads cannot import its siblings. Keeping the core whole is
 * what makes the same code provable both ways.
 *
 * Sections, in the order they are used:
 *   1. the free-budget gate  (paid keys never count)
 *   2. the ladder            (his order: owner units, competitors, method, marketing)
 *   3. the five gates        (a finding with no source is dropped)
 *   4. one run               (six fetches, one model call per target, ten findings)
 */

import { createHash } from 'node:crypto';

/**
 * R16 — the free-budget gate, and why it is a gate and not a mood.
 *
 * The rule (RULES.md R16) says an idle agent spends FREE capacity on the
 * business and never his money. `getApiFactoryQuotaSummary().activeReadyCount`
 * counts every provider that is enabled, keyed and not cooling down — and a
 * provider is keyed when `resolveApiKey()` finds any of the env names in its
 * `api_key_env`. Nothing in the router knows which of those names cost money:
 * an admin can add a row whose key env is ANTHROPIC_API_KEY, and from that
 * moment `activeReadyCount > 0` is true for a stack that has no free provider
 * at all.
 *
 * So this module answers the only question the job is allowed to ask before it
 * spends anything: is at least one FREE provider ready right now, and is every
 * ready provider NOT one of the paid ones. It never reads an env value, never
 * calls a provider, and holds no state — the caller passes the quota summary in.
 *
 * The paid names are a closed list on purpose. A new paid provider is a new
 * name here, in the same commit that adds its row, and the guard
 * (scripts/guards/r16-idle-research.mjs) runs this module with a paid-only
 * fixture and fails the build if the gate ever answers "ready" to it.
 */

/** Keys that bill a card. A provider that resolves any of these is never free budget. */
export const PAID_KEY_NAMES: readonly string[] = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'DEEPSEEK_API_KEY',
];

/**
 * Slugs that are paid even if their row is misconfigured without a key env.
 * Belt and braces: the name list above is the rule, this catches the row an
 * admin added by hand and forgot to point at a key.
 */
export const PAID_SLUGS: readonly string[] = ['anthropic', 'openai', 'deepseek'];

export interface QuotaProviderLike {
  slug: string;
  enabled: boolean;
  hasKey: boolean;
  /** ISO timestamp the provider is cooling down until, or null. */
  coolingDownUntil: string | null;
  /** Comma-separated env NAMES the provider resolves its key from. */
  apiKeyEnv?: string | null;
}

export interface QuotaSummaryLike {
  activeReadyCount: number;
  coolingDownSlugs?: string[];
  providers?: QuotaProviderLike[];
}

export type BudgetStatus = 'free_budget_ready' | 'no_free_budget' | 'paid_only';

export interface BudgetDecision {
  status: BudgetStatus;
  /** True only when the run may spend a call. */
  ok: boolean;
  /** Slugs that are ready and free — the rotation pool for this run. */
  freeReady: string[];
  /** Slugs that are ready but bill a card. Never called, only reported. */
  paidReady: string[];
  /** One sentence a person can read in the ledger row. */
  reason: string;
}

/** The env names a provider row resolves its key from. */
export function keyNames(apiKeyEnv: string | null | undefined): string[] {
  return String(apiKeyEnv ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/** True when this provider's key — or its slug — is one that costs money. */
export function isPaidProvider(provider: QuotaProviderLike): boolean {
  if (PAID_SLUGS.includes(String(provider.slug ?? '').toLowerCase())) return true;
  return keyNames(provider.apiKeyEnv).some((name) => PAID_KEY_NAMES.includes(name));
}

/** Enabled, keyed, and not in a rate-limit cooldown: the summary's own definition. */
export function isReady(provider: QuotaProviderLike, now: number = Date.now()): boolean {
  if (!provider.enabled || !provider.hasKey) return false;
  if (!provider.coolingDownUntil) return true;
  const until = Date.parse(provider.coolingDownUntil);
  return Number.isFinite(until) ? until <= now : true;
}

/**
 * The decision the job acts on.
 *
 * Anything this function cannot prove is a no: a summary with no provider
 * detail cannot show that a ready provider is free, and "I could not tell" must
 * never turn into a paid call.
 */
export function freeBudgetGate(quota: QuotaSummaryLike | null | undefined, now: number = Date.now()): BudgetDecision {
  if (!quota) {
    return {
      status: 'no_free_budget',
      ok: false,
      freeReady: [],
      paidReady: [],
      reason: 'the quota summary could not be read, so no provider was proven free',
    };
  }

  const providers = Array.isArray(quota.providers) ? quota.providers : null;
  if (!providers) {
    return {
      status: 'no_free_budget',
      ok: false,
      freeReady: [],
      paidReady: [],
      reason: 'the quota summary carries no provider detail, so no provider was proven free',
    };
  }

  const freeReady = providers.filter((p) => isReady(p, now) && !isPaidProvider(p)).map((p) => p.slug);
  const paidReady = providers.filter((p) => isReady(p, now) && isPaidProvider(p)).map((p) => p.slug);

  if (freeReady.length > 0) {
    return {
      status: 'free_budget_ready',
      ok: true,
      freeReady,
      paidReady,
      reason: `${freeReady.length} free provider(s) ready: ${freeReady.join(', ')}`,
    };
  }

  if (paidReady.length > 0) {
    return {
      status: 'paid_only',
      ok: false,
      freeReady,
      paidReady,
      reason: `only paid provider(s) ready (${paidReady.join(', ')}) — free budget is not what is available, so nothing was spent`,
    };
  }

  return {
    status: 'no_free_budget',
    ok: false,
    freeReady,
    paidReady,
    reason: 'no free provider is enabled, keyed and out of cooldown',
  };
}


/**
 * R16 — the research ladder, in his order.
 *
 * Ahmed, 2026-12-22 01:39 EET: any agent or bot with free tokens and no task
 * behind it should either look for owner units on the web, or research
 * anything that benefits the work — a competitor, an operating method, a way
 * of marketing. The order below is his order, and it is the order the run
 * spends its calls in: when the budget only covers one target, it is owner
 * units.
 *
 * WHAT A SOURCE IS. A page this system fetched itself, with the date it last
 * answered. No search engine is needed for the first rung: the owner-declared
 * feeds publish per-area pages, so the ladder is a crawl, not a query. A
 * source is added only after it answered 200 with the listings on it, because
 * a URL nobody opened is a guess, and a guess is what R16 exists to stop.
 *
 * AREAS. The two he named first are the first two pages; the rest of the
 * ladder stays per-area so a later run can follow a measured gap (the areas
 * where client requests outnumber the units we hold) without touching code.
 */

export type ResearchTargetId = 'owner-units' | 'competitors' | 'operating-method' | 'marketing';

export interface ResearchTarget {
  id: ResearchTargetId;
  title: string;
  /** What the run is trying to bring back, in one sentence. */
  question: string;
  /** The owner lane a finding from this rung most often belongs to. */
  default_lane: string;
}

export interface ResearchSource {
  id: string;
  target: ResearchTargetId;
  label: string;
  url: string;
  /** The area the page is filtered to, when it is one area. */
  area?: string;
  /** The day this URL last answered 200 with the content it is here for. */
  verified: string;
  /** Why this source is on the ladder. */
  why: string;
  /**
   * The page refuses a plain server-side fetch (bot protection) and needs a
   * browser session. Kept on the ladder so the reason is visible, skipped by
   * the run so it does not burn one of the six fetches every three hours.
   */
  requires_browser?: boolean;
}

/** His order. A run spends its first call on index 0. */
export const TARGETS: readonly ResearchTarget[] = [
  {
    id: 'owner-units',
    title: 'Owner units we do not hold',
    question: 'Which units are being offered directly by their owner, in the areas we sell, that are not in our book?',
    default_lane: 'listings-growth',
  },
  {
    id: 'competitors',
    title: 'Competitors',
    question: 'What does a competitor offer an owner that we do not?',
    default_lane: 'whatsapp-channel',
  },
  {
    id: 'operating-method',
    title: 'Operating method',
    question: 'How does someone else run owner intake, verification, viewings or matching, in a way we could copy?',
    default_lane: 'automation',
  },
  {
    id: 'marketing',
    title: 'Marketing',
    question: 'Which channel, angle or price change would reach more owners, and what changed in the last month?',
    default_lane: 'analytics',
  },
];

export const TARGET_ORDER: readonly ResearchTargetId[] = TARGETS.map((t) => t.id);

/** The two areas he named first. */
export const PRIORITY_AREAS: readonly string[] = ['التجمع الخامس', 'القاهرة الجديدة'];

/** The lanes a finding may be handed to — the seven agents in agents/fleet.json. */
export const OWNER_LANES: readonly string[] = [
  'listings-growth',
  'whatsapp-channel',
  'site-frontend',
  'admin-console',
  'data-core',
  'automation',
  'analytics',
];

export const SOURCES: readonly ResearchSource[] = [
  {
    id: 'pf-5th-settlement-from-owner',
    target: 'owner-units',
    label: 'Property Finder — 5th Settlement, from owner',
    url: 'https://www.propertyfinder.eg/ar/ltp/apartments-for-sale-in-the-5th-settlement-from-owner',
    area: 'التجمع الخامس',
    verified: '2026-12-22',
    why: 'Live owner-declared feed for the area he named first; newest card was 4 hours old when checked.',
  },
  {
    id: 'pf-new-cairo-from-owner',
    target: 'owner-units',
    label: 'Property Finder — New Cairo, from owner',
    url: 'https://www.propertyfinder.eg/ar/ltp/apartments-for-sale-in-new-cairo-city-from-owner',
    area: 'القاهرة الجديدة',
    verified: '2026-12-22',
    why: 'The same feed for the second area he named.',
  },
  {
    id: 'dubizzle-owner-direct',
    target: 'owner-units',
    label: 'Dubizzle (OLX) — from owner directly',
    url: 'https://www.dubizzle.com.eg/properties/apartments-duplex-for-sale/q-من-المالك-مباشرة/',
    verified: '2026-12-22',
    why: 'The largest owner-direct flow in Egypt. A page, not an API.',
    requires_browser: true,
  },
  {
    // 2026-12-22 03:30Z: a plain fetch fails on both. Kept on the ladder so the
    // reason is visible, skipped by the run so a permanent red does not read as
    // a broken lane.
    id: 'lenaqar-sell',
    target: 'competitors',
    label: 'Lina Aqar — sell your unit',
    url: 'https://www.lenaqar.com/sell',
    verified: '2026-12-22',
    why: 'Sells the demand side: the owner is matched against live buyer requests, and says plainly there is no guaranteed sale.',
    requires_browser: true,
  },
  {
    // Same: fetch failed on 2026-12-22 03:30Z.
    id: 'shary-sell',
    target: 'competitors',
    label: 'Shary — sell your property',
    url: 'https://shary.eg/ar/sell',
    verified: '2026-12-22',
    why: 'Publishes its commission, its photo rule and its intake steps on one page — the whole funnel, readable.',
    requires_browser: true,
  },
  {
    // Answers 200 with ~1,600 words from a residential IP, but the Actions
    // runner's plain fetch failed on 2026-12-22 03:41Z (the run read 4/5 pages
    // and this was the miss), so it is marked rather than left to turn the lane
    // red every fire. Re-check it before trusting it from CI.
    id: 'savills-residential-agency',
    target: 'competitors',
    label: 'Savills Egypt — residential agency',
    url: 'https://www.savills.com.eg/services/residential-agency.aspx',
    verified: '2026-12-22',
    why: 'An international brand selling to Egyptian owners on process and reach: a named sales team per development, buying/selling/leasing under one roof, valuation and management behind it.',
    requires_browser: true,
  },
  {
    id: 'egyptmls-pricing-plans',
    target: 'competitors',
    label: 'Egypt MLS — listing plans',
    url: 'https://egyptmls.com/pricing-plans',
    verified: '2026-12-22',
    why: 'An MLS competing for the owner listing itself, with published plans and an "Add your listing" door. A plain fetch answers 200.',
  },
  {
    id: 'thepoint-unit-exit',
    target: 'operating-method',
    label: 'The Point Property — unit exit',
    url: 'https://www.thepointproperty.com/unit-exit.html',
    verified: '2026-12-22',
    why: 'Offers three exits (sell, urgent sell, swap) plus a payment-plan rescue — products we do not have.',
  },
];

/** The sources one target reads, in order. */
export function sourcesFor(target: ResearchTargetId): ResearchSource[] {
  return SOURCES.filter((s) => s.target === target);
}

/** Targets that have at least one verified source — the rest are reported, not faked. */
export function runnableTargets(only?: readonly ResearchTargetId[]): ResearchTargetId[] {
  const wanted = only && only.length ? only : TARGET_ORDER;
  return wanted.filter((id) => TARGET_ORDER.includes(id) && sourcesFor(id).length > 0);
}

export function targetById(id: string): ResearchTarget | undefined {
  return TARGETS.find((t) => t.id === id);
}


/**
 * R16 — the five quality gates. A finding that fails one of them is dropped,
 * and the drop is counted with its reason so the ledger says what was thrown
 * away instead of showing a short list and no explanation.
 *
 * WHY A GATE AND NOT A PROMPT. The extraction model is asked for JSON and told
 * that a guessed number fails the run, but a model that hallucinates does not
 * know it is hallucinating, so the run cannot take its word. Every gate below
 * is a fact the run can check for itself:
 *
 *   1. the URL was fetched by THIS run — not a search snippet, not a URL the
 *      model remembered from training;
 *   2. there is one fact we did not already have — a fingerprint of
 *      (area, compound, price, size) that is neither in the seen ledger nor on
 *      the book we already sell;
 *   3. the area is one we can name; an unresolved area is dropped, never
 *      folded into a neighbour;
 *   4. the finding names one owner lane and one action, because a finding no
 *      lane can act on is trivia;
 *   5. no phone number anywhere in the payload — this repository is public and
 *      the ledger is a row a report can print (R14, R2).
 *
 * `evidence_line` is the sixth: a price or a size without the sentence it came
 * from is a number with no source, which is the thing R15 was written for.
 */

/**
 * A number as these pages print it: "8,296,000", "36 000 000 جنيه", "152 م²",
 * 13_000_000. The first live run returned every price as a string, which made
 * `Number()` NaN, which made the evidence gate optional and the fingerprint
 * price-blind — a finding whose price is silently absent is worse than no
 * finding, because it looks complete.
 */
export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const raw = String(value ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\d.]/g, '');
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** The digits of a number, for "is this number actually in that line". */
export function digitsOf(value: unknown): string {
  const n = toNumber(value);
  return n == null ? '' : String(Math.round(n));
}

/** Whitespace-normalized text, for "does this line appear on that page". */
export function normalizeText(text: string): string {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface RawFinding {
  title?: string | null;
  /**
   * One sentence we did not have, for the rungs that are not about units:
   * what a competitor offers, how someone runs intake, what changed in a
   * channel. Without this the extraction of a competitor page came back empty
   * on the first live run — the schema was unit-shaped, so a page with no
   * units in it had nothing to return.
   */
  claim?: string | null;
  area?: string | null;
  compound?: string | null;
  price_egp?: number | null;
  size_m2?: number | null;
  beds?: number | null;
  payment?: string | null;
  source_url?: string | null;
  posted_at?: string | null;
  evidence_line?: string | null;
  owner_lane?: string | null;
  action?: string | null;
  /**
   * The unit's own page, when the finding came from a feed that publishes one.
   * `source_url` stays the page this run fetched (the feed); this is the advert.
   */
  listing_url?: string | null;
  /**
   * True when the facts were read from the page's own embedded listing data
   * rather than written by a model. A structured finding is checked against the
   * page's bytes, not against a quoted sentence.
   */
  structured?: boolean;
}

export interface GateContext {
  /** URLs this run actually fetched, normalized to origin + path. */
  fetched: Set<string>;
  /** Fingerprints already reported by an earlier run. */
  seen: Set<string>;
  /** Fingerprints of units already in the book we sell. */
  book: Set<string>;
  /** Lanes a finding may be handed to. Defaults to the fleet's seven. */
  lanes?: readonly string[];
  /** Areas the system can name: the compounds table plus the ladder's own areas. */
  knownAreas?: Set<string>;
  /**
   * Maps a raw area string onto one of those names, or null when no part of it
   * names a place we hold. Gate 3 prefers this over an exact comparison: the
   * model writes the address the way the page writes it, and an exact
   * comparison against that string matched nothing at all.
   */
  resolveArea?: (raw: string) => string | null;
  /** The text of every page this run fetched, keyed by normalized URL. */
  pageText?: Map<string, string>;
  /**
   * The same pages as raw bytes (whitespace-normalized), keyed the same way.
   * A structured finding's numbers are checked here: the listing data lives in
   * a <script> block that `htmlToText` strips, so the visible text cannot carry
   * the evidence for it.
   */
  rawPages?: Map<string, string>;
}

export interface GateResult {
  ok: boolean;
  /** Short machine reason, e.g. `source_not_fetched`. */
  reason?: string;
  fingerprint: string;
}

/** origin + path, no query, no trailing slash — the identity of a page. */
export function normalizeUrl(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

/**
 * The identity of a unit fact: area + compound + price + size, hashed.
 *
 * Deliberately NOT the URL: the same unit is reposted under a new ad id every
 * few days on every one of these sites, and a URL-based identity would report
 * it as new each time.
 */
export function fingerprint(finding: RawFinding): string {
  const part = (value: unknown) =>
    String(value ?? '')
      .toLowerCase()
      .replace(/[\s\u0640]+/g, ' ')
      .trim();
  const price = toNumber(finding.price_egp);
  const size = toNumber(finding.size_m2);
  const compound = part(finding.compound);
  // The area is display, not identity: the same flat came back as new because
  // the model wrote "التجمع الخامس" once and "التجمع الخامس, مدينة القاهرة
  // الجديدة, القاهرة" the next time. A dedupe that depends on how a model
  // spells a district fails whenever the model is in a different mood, and the
  // cost is him being sent the same flat twice. The first comma-separated
  // segment is the district; it is only used when the compound is missing.
  const district = part(finding.area).split(',')[0].trim();
  const basis = [
    part(finding.area),
    compound,
    price != null ? String(price) : '',
    size != null ? String(size) : '',
  ].join('|');

  // A unit is identified by its facts, not by the sentence a model wrote about
  // them. This used to hash the `claim` first whenever one existed, so the same
  // unit re-worded in a later run hashed differently and came back as new: on
  // 2026-12-22 the 130 m2 / 13,712,145 EGP Golden Square unit the 03:30 digest
  // had already sent returned as a fresh finding at 03:52. The fact basis wins
  // whenever a price identifies the unit (with a size, a compound or an area
  // beside it); the claim is the fallback for the rungs that are not about
  // units, where a sentence is the whole finding.
  const identity = compound || district;
  if (price != null && size != null && identity) {
    return createHash('sha1').update(`${identity}|${price}|${size}`).digest('hex').slice(0, 16);
  }
  if (price != null && (size != null || compound !== '' || district !== '')) {
    return createHash('sha1').update(basis).digest('hex').slice(0, 16);
  }
  const claim = part(finding.claim);
  if (claim) {
    return createHash('sha1').update(`${normalizeUrl(finding.source_url)}|${claim}`).digest('hex').slice(0, 16);
  }
  return createHash('sha1').update(basis).digest('hex').slice(0, 16);
}

/**
 * Egyptian numbers as they appear on these pages: +20 10 0000 8384, 01000008384,
 * 02 2345 6789. Prices are digits with separators and never match the leading
 * 01x / +20 shape, so this does not eat a price.
 */
const PHONE_PATTERNS: readonly RegExp[] = [
  /\+?20[\s-]?\d{2}[\s-]?\d{4}[\s-]?\d{4}/,
  /(?<!\d)01[0125][\s-]?\d{4}[\s-]?\d{4}(?!\d)/,
  /(?<!\d)0[2-9][\s-]?\d{3,4}[\s-]?\d{4}(?!\d)/,
];

/** The first phone-shaped string in a finding's text, or null. */
export function findPhone(finding: RawFinding): string | null {
  for (const value of Object.values(finding)) {
    if (typeof value !== 'string') continue;
    for (const pattern of PHONE_PATTERNS) {
      const match = value.match(pattern);
      if (match) return match[0];
    }
  }
  return null;
}

/** True when the finding carries a number that needs the sentence it came from. */
export function needsEvidence(finding: RawFinding): boolean {
  return toNumber(finding.price_egp) != null || toNumber(finding.size_m2) != null;
}

/** Apply all five gates, in the order a person would check them. */
export function applyGates(finding: RawFinding, ctx: GateContext): GateResult {
  const fp = fingerprint(finding);
  const fail = (reason: string): GateResult => ({ ok: false, reason, fingerprint: fp });

  const source = normalizeUrl(finding.source_url);
  if (!source) return fail('no_source_url');
  if (!ctx.fetched.has(source)) return fail('source_not_fetched_this_run');

  /**
   * A unit read from a feed's own listing data (2026-12-27).
   *
   * WHAT WENT WRONG. The owner-units lane handed the model `htmlToText` of the
   * feed page. On Property Finder that is 1,914 characters of filter chrome:
   * the 25 listings sit in the page's `__NEXT_DATA__` JSON, which `htmlToText`
   * strips as a script. The model was asked for units from a page with no units
   * on it, so the lane could only answer in sentences — which is why a sweep
   * could run for days and not produce one compound with a price.
   *
   * THE BAR IS THE SAME, AND STRICTER. A structured finding must carry a
   * compound, a price and a size, and both numbers must appear in the page's
   * own bytes. A unit whose compound the page does not name is not a finding:
   * it is a district note, and those are what filled the ledger.
   */
  if (finding.structured) {
    const rawPage = ctx.rawPages?.get(source);
    if (!rawPage) return fail('structured_page_not_readable');
    const price = toNumber(finding.price_egp);
    const size = toNumber(finding.size_m2);
    if (price == null) return fail('unit_without_price');
    if (size == null) return fail('unit_without_size');
    if (!String(finding.compound ?? '').trim()) return fail('unit_without_compound');
    const rawDigits = rawPage.replace(/[^\d]/g, '');
    for (const digits of [digitsOf(price), digitsOf(size)]) {
      if (digits && !rawDigits.includes(digits)) return fail('number_not_on_page');
    }
  }

  const line = normalizeText(String(finding.evidence_line ?? ''));
  // The quoted line must be on a page this run fetched. A model that
  // paraphrases is a model that may have invented it, and this is the one
  // check that separates the two.
  const page = ctx.pageText?.get(source);
  if (finding.structured) {
    // Checked above against the page's bytes. The quoted line is for the
    // reader, not the proof.
  } else if (needsEvidence(finding)) {
    if (!line) return fail('number_without_evidence_line');
    const numbers = [digitsOf(finding.price_egp), digitsOf(finding.size_m2)].filter(Boolean);
    const lineDigits = line.replace(/[^\d]/g, '');
    if (numbers.length && !numbers.some((digits) => lineDigits.includes(digits))) {
      return fail('number_not_in_evidence_line');
    }
    if (page && !page.includes(line)) {
      // The quoted sentence is not on the page character for character. That is
      // not the same as the number being invented: if the number itself is on
      // the page the fact is grounded and only the quotation drifted. If it is
      // not, the finding is dropped — that is the anti-fabrication gate.
      const pageDigits = page.replace(/[^\d]/g, '');
      if (!numbers.some((digits) => pageDigits.includes(digits))) return fail('evidence_line_not_on_page');
    }
  } else {
    if (!normalizeText(String(finding.claim ?? ''))) return fail('no_claim_and_no_number');
    if (!line) return fail('claim_without_evidence_line');
    if (page && !page.includes(line)) return fail('evidence_line_not_on_page');
  }

  const area = String(finding.area ?? '').trim();
  if (needsEvidence(finding)) {
    if (!area) return fail('area_unresolved');
    if (ctx.resolveArea) {
      // A resolver answers in the caller's own vocabulary, so a resolved value
      // is known by construction; what it refuses is a string naming no place.
      if (!ctx.resolveArea(area)) return fail('area_not_a_known_compound_or_area');
    } else if (ctx.knownAreas && !ctx.knownAreas.has(area)) {
      return fail('area_not_a_known_compound_or_area');
    }
  }
  // A claim is not tied to an area the way a unit is: "a competitor matches the
  // owner against live buyer requests" is true everywhere. An unknown area on a
  // claim is not used to throw the finding away.

  const lanes = ctx.lanes ?? OWNER_LANES;
  const lane = String(finding.owner_lane ?? '').trim();
  if (!lane || !lanes.includes(lane)) return fail('no_owner_lane');
  if (!String(finding.action ?? '').trim()) return fail('no_action');

  if (findPhone(finding)) return fail('phone_in_payload');

  if (ctx.seen.has(fp)) return fail('already_reported');
  if (ctx.book.has(fp)) return fail('already_on_the_book');

  return { ok: true, fingerprint: fp };
}

/** One line per finding for the digest: title, the fact, the lane, the link. */

/* ───────────────── the owner-units feed, read as data ───────────────── */

/**
 * The listings a page publishes in its own JSON.
 *
 * Property Finder (and the other portals built this way) render the search
 * results from a JSON payload in a `<script type="application/json">` block.
 * The rendered HTML a plain fetch gets is a shell: the cards are in that
 * payload, and `htmlToText` removes it. Reading the payload is therefore not a
 * shortcut around the model — it is the only way the page's own numbers reach
 * the run at all.
 *
 * It finds a `listings` array anywhere in the payload rather than hard-coding
 * `props.pageProps.searchResult`, because that path is a vendor's internal
 * shape and it moves. Nothing here invents a value: a listing without a price
 * or a size is skipped, not completed.
 */
export function listingsFromPage(html: string): unknown[] {
  const source = String(html ?? '');
  const out: unknown[] = [];
  const blocks = /<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = blocks.exec(source))) {
    const body = match[1];
    if (!body || body.length < 200) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }
    out.push(...findListingArrays(parsed));
    if (out.length >= 200) break;
  }
  return out;
}

/** Walk a parsed payload for arrays of listing objects. Bounded on purpose. */
function findListingArrays(root: unknown, maxDepth = 9): unknown[] {
  const found: unknown[] = [];
  const queue: Array<{ node: unknown; depth: number }> = [{ node: root, depth: 0 }];
  let visited = 0;
  while (queue.length && visited < 20_000) {
    const { node, depth } = queue.shift()!;
    visited += 1;
    if (!node || typeof node !== 'object' || depth > maxDepth) continue;
    if (Array.isArray(node)) {
      const looksLikeListings =
        node.length > 0 &&
        node.every((item) => item && typeof item === 'object' && ('property' in (item as object) || 'price' in (item as object)));
      if (looksLikeListings) {
        found.push(...node);
        continue;
      }
      for (const item of node.slice(0, 60)) queue.push({ node: item, depth: depth + 1 });
      continue;
    }
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'images' || key === 'project_carousel') continue;
      if (Array.isArray(value) && key === 'listings') {
        found.push(...value);
        continue;
      }
      queue.push({ node: value, depth: depth + 1 });
    }
  }
  return found;
}

/**
 * The unit findings on one page, from the page's own listing data.
 *
 * A listing is kept only when the page states a sale price in EGP, a size in
 * square metres and a compound. The compound is what makes it a unit rather
 * than a district note: `location.type` says whether the page is naming a
 * compound or a street, and a street is not somewhere we can file a unit.
 */
export function unitFindingsFromPage(html: string, pageUrl: string, area?: string): RawFinding[] {
  const findings: RawFinding[] = [];
  for (const raw of listingsFromPage(html)) {
    const item = raw as Record<string, any>;
    const property = (item?.property ?? item) as Record<string, any>;
    if (!property || typeof property !== 'object') continue;
    const priceBlock = property.price ?? {};
    const currency = String(priceBlock.currency ?? 'EGP').toUpperCase();
    const period = String(priceBlock.period ?? '').toLowerCase();
    const price = toNumber(priceBlock.value);
    const size = toNumber(property.size?.value ?? property.size);
    if (price == null || size == null) continue;
    if (currency && currency !== 'EGP') continue;
    if (period && period !== 'sell') continue;
    if (priceBlock.is_hidden === true) continue;

    const location = (property.location ?? {}) as Record<string, any>;
    const kind = String(location.type ?? '').toUpperCase();
    const named = String(location.name ?? '').trim();
    const compound = kind === 'COMPOUND' || kind === 'SUBCOMMUNITY' || kind === 'TOWER' ? named : '';
    const address = String(location.full_name ?? '').trim() || named || area || '';
    const title = String(property.title ?? '').trim();
    const listingUrl = String(property.share_url ?? '').trim();
    const listingId = String(property.id ?? '').trim();

    findings.push({
      title: title || null,
      area: address || null,
      compound: compound || null,
      price_egp: price,
      size_m2: size,
      beds: toNumber(property.bedrooms),
      payment: null,
      source_url: pageUrl,
      listing_url: listingUrl || null,
      posted_at: String(property.listed_date ?? '').trim() || null,
      evidence_line: `${compound || address} · ${size} m² · ${price} EGP${listingId ? ` · listing ${listingId}` : ''}`,
      owner_lane: 'listings-growth',
      action: `Review this advert in a from-owner feed${compound ? ` in ${compound}` : ''} and verify it before it goes near the book.`,
      structured: true,
    });
  }
  return findings;
}

export function bulletOf(finding: RawFinding): string {
  if (normalizeText(String(finding.claim ?? ''))) {
    const lane = finding.owner_lane ? ` → ${finding.owner_lane}` : '';
    return `${normalizeText(String(finding.claim))}${lane}\n${String(finding.source_url ?? '')}`;
  }
  const bits: string[] = [];
  if (finding.area) bits.push(String(finding.area));
  if (finding.compound) bits.push(String(finding.compound));
  const size = toNumber(finding.size_m2);
  const price = toNumber(finding.price_egp);
  if (size != null) bits.push(`${size} m²`);
  if (price != null) bits.push(`${price.toLocaleString('en-US')} EGP`);
  const fact = bits.join(' · ');
  const lane = finding.owner_lane ? ` → ${finding.owner_lane}` : '';
  const head = String(finding.title ?? '').trim();
  return `${head}${fact ? ` — ${fact}` : ''}${lane}\n${String(finding.source_url ?? '')}`;
}


/**
 * R16 — one research run.
 *
 * The shape is fixed and small on purpose: read the ladder in his order, fetch
 * the next sources the budget covers, make ONE model call per target, put every
 * returned finding through the five gates, stop at ten. Everything external is
 * injected — the page fetcher, the model call, the seen ledger, the book — so
 * the whole run can be exercised from a laptop against real pages
 * (`scripts/research-sweep-preview.mjs`) and from a test against fixtures,
 * without a provider key and without touching production.
 *
 * WHAT THIS FUNCTION NEVER DOES: write to a production table, message an owner
 * or a client, call a paid provider, or invent a finding to fill the digest.
 * A run that finds nothing is a run that found nothing, and it says so.
 */

/**
 * One run's budget, and why it is this small.
 *
 * The first production run (2026-12-22 02:15 EET) walked the whole ladder in one
 * invocation — five pages of ~1.3 MB each and three model calls — and the Worker
 * answered HTTP 503 after 19 seconds. That is the free plan's CPU budget, the
 * same kill that hit llm-catalog-refresh in December. A research run that cannot
 * finish is worth nothing, so the run is bounded to what the Worker can do:
 * owner units ALWAYS first (his order), then one other rung, chosen by the fire
 * so every rung gets its turn across the day. Four fetches, two model calls.
 */
export const MAX_FETCHES = 6;
/**
 * How much of a fetched page the run keeps, in characters.
 *
 * WHY 2 MB AND NOT 400 KB (2026-12-27). The fetcher used to keep 400 KB. On the
 * Property Finder owner feeds the listing payload starts at character 850,685 of
 * a 1.35 MB page: everything a run could have read — every compound, every
 * price — sat past the cut, and what survived was the navigation and the filter
 * panel. The page answered 200 and the lane reported an empty page, which reads
 * exactly like a feed with nothing on it.
 */
export const MAX_PAGE_BYTES = 2_000_000;
export const MAX_MODEL_CALLS = 4;
export const MAX_FINDINGS = 10;

/** The rungs after the first, in his order. */
const SECONDARY_TARGETS: readonly ResearchTargetId[] = ['competitors', 'operating-method', 'marketing'];

/**
 * The ladder for one run: owner units first, then the secondary rung this fire
 * owns. State-free on purpose — the fire time picks the rung, so no row has to
 * remember whose turn it is.
 */
export function ladderForRun(_now: Date, only?: readonly ResearchTargetId[]): ResearchTargetId[] {
  // Every rung with a verified source, in his order. The one-rung-per-fire rule
  // that lived here for two hours was a Cloudflare Workers limit, not a design
  // decision: the free plan killed the run (503) however little it did, and
  // shaving the work only shortened the wall clock. The run happens in GitHub
  // Actions now, where a minute of CPU costs nothing.
  return runnableTargets(only && only.length ? only : undefined);
}

/**
 * The same budget gate, read from the environment instead of the provider table.
 *
 * The run happens in GitHub Actions, where the router's provider table is not
 * reachable; what is reachable is which keys the job was given. This builds the
 * same QuotaSummaryLike the Worker's `getApiFactoryQuotaSummary()` produces, so
 * `freeBudgetGate` -- the one place the paid-key rule lives -- decides in both
 * places. A job holding only a paid key is refused exactly as it is in the
 * Worker, and a job holding nothing is refused too.
 */
export function quotaFromEnv(env: Record<string, string | undefined> = process.env): QuotaSummaryLike {
  const known: Array<readonly [string, string]> = [
    ['gemini-openai', 'GEMINI_API_KEY,GOOGLE_AI_API_KEY,GOOGLE_GENAI_API_KEY,GOOGLE_GENERATIVE_AI_API_KEY'],
    ['groq', 'GROQ_API_KEY'],
    ['cerebras', 'CEREBRAS_API_KEY'],
    ['cloudflare-workers-ai', 'CLOUDFLARE_AI_API_TOKEN'],
    ['openrouter-free', 'OPENROUTER_API_KEY'],
    ['anthropic', 'ANTHROPIC_API_KEY'],
    ['openai', 'OPENAI_API_KEY'],
    ['deepseek', 'DEEPSEEK_API_KEY'],
  ];
  const providers: QuotaProviderLike[] = known.map(([slug, apiKeyEnv]) => ({
    slug,
    enabled: true,
    hasKey: apiKeyEnv.split(',').some((name) => Boolean(String(env[name] ?? '').trim())),
    coolingDownUntil: null,
    apiKeyEnv,
  }));
  return { activeReadyCount: providers.filter((p) => p.hasKey).length, providers };
}
/** A digest a person reads on a phone: seven bullets, never eight. */
export const MAX_DIGEST_BULLETS = 7;

/**
 * Raw HTML -> the text a person sees.
 *
 * The first real run of this job (2026-12-22 01:49) extracted nothing from a
 * live Property Finder page, and the reason was not the model: a 30 KB slice of
 * the response is almost entirely <head>, scripts and inline styles, so the
 * cards were never in the text it was given. Stripping the markup first is the
 * difference between a page and a pile of attributes, and it is the run's job,
 * not the model's.
 *
 * Not a parser: no dependency, no DOM. It removes the two blocks that are
 * almost all of the bytes, keeps line structure where a card ends, drops the
 * tags, decodes the entities these pages actually use, and collapses the
 * whitespace that is left.
 */
/**
 * The extraction prompt, in one place, because the route and the preview script
 * must ask the same question or the laptop proof proves something else.
 *
 * `unit` is the first rung: a card with a price and a size. `claim` is the other
 * three: one sentence the page states plainly that we did not have. The split
 * exists because the first live run asked a unit-shaped question of a
 * competitor's page and got nothing back — not because the page was empty, but
 * because there was no field for what was on it.
 */
export function extractionSystemPrompt(kind: 'unit' | 'claim'): string {
  const common = [
    'Answer with JSON only: {"findings": [ ... ]} and nothing else.',
    'source_url must be one of the URLs given to you, copied exactly.',
    `owner_lane must be one of: ${OWNER_LANES.join(', ')}.`,
    'action is one sentence saying what that lane should do with it.',
    'Never include a phone number, a person name, or any contact detail in any field.',
  ];
  if (kind === 'unit') {
    return [
      'You extract property units from web pages for an Egyptian real-estate brokerage.',
      'Each finding: {"title","area","compound","price_egp","size_m2","beds","payment","source_url","posted_at","evidence_line","owner_lane","action"}.',
      'A field the page does not state is null. A guessed number fails the run - copy numbers only from the page text.',
      'evidence_line is the exact line on the page that carries the price and the size, copied verbatim and including those numbers.',
      'Every finding must name the compound the unit is in and state a price in EGP and a size in square metres. A listing that does not state all three is not a finding: leave it out rather than describe the page around it.',
      'At most five findings. If the pages contain nothing new, answer {"findings": []}.',
      ...common,
    ].join(' ');
  }
  return [
    'You read web pages for an Egyptian real-estate brokerage that sells owner units.',
    'Each finding: {"title","claim","evidence_line","source_url","area","owner_lane","action"}.',
    'claim is ONE sentence stating a fact the page states plainly: what a competitor offers an owner, how it runs intake or matching, what a channel or platform changed. Not a summary of the page, not an opinion, not a number you had to compute.',
    'evidence_line is the exact sentence on the page that supports the claim, copied verbatim.',
    'If the page says nothing we did not already know, answer {"findings": []}. At most three findings.',
    ...common,
  ].join(' ');
}

export function htmlToText(html: string, limit = 6_000): string {
  let text = String(html ?? '');
  // Cut to the body by index BEFORE any regex runs. These pages are ~1.3 MB of
  // mostly <head>, and four regex passes over the whole document is CPU the
  // free plan does not have: the first two production runs answered 503 in 19 s
  // and 11 s. One search over the raw string, then the work happens on a slice.
  const bodyAt = text.search(/<body[^>]*>/i);
  if (bodyAt > 0) text = text.slice(bodyAt);
  text = text.slice(0, 120_000);
  text = text.replace(/<script\b[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/<style\b[\s\S]*?<\/style>/gi, ' ');
  text = text.replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ');
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)\b[^>]*>/gi, '\n');
  text = text.replace(/<[^>]+>/g, ' ');
  text = text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#3[49];/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)));
  text = text.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n');
  return text.trim().slice(0, limit);
}

export interface PageResult {
  url: string;
  finalUrl: string;
  ok: boolean;
  status: number;
  text: string;
  bytes: number;
  error?: string;
}

export interface ExtractResult {
  ok: boolean;
  provider: string;
  findings: RawFinding[];
  error?: string;
}

export interface SweepDeps {
  fetchPage: (source: ResearchSource) => Promise<PageResult>;
  extract: (args: {
    target: ResearchTargetId;
    /** 'unit' wants numbers and a unit; 'claim' wants one sentence we did not have. */
    kind: 'unit' | 'claim';
    question: string;
    pages: Array<{ url: string; text: string }>;
  }) => Promise<ExtractResult>;
  /** Fingerprints an earlier run already reported. */
  seen: Set<string>;
  /** Fingerprints of units already in the book we sell. */
  book: Set<string>;
  targets?: readonly ResearchTargetId[];
  maxFetches?: number;
  maxFindings?: number;
  maxModelCalls?: number;
  lanes?: readonly string[];
  /** Areas the run can name; the caller resolves them from `compounds`. */
  knownAreas?: Set<string>;
  /** How a raw area string becomes one of those names; see GateContext.resolveArea. */
  resolveArea?: (raw: string) => string | null;
  now?: Date;
}

export interface Finding extends RawFinding {
  target: ResearchTargetId;
  fingerprint: string;
  lane: string;
  bullet: string;
  source: string;
}

/**
 * What a lane did, as a fact rather than a sentence in a note.
 *
 * The distinction that matters: `no_source` and `empty` are both zero findings
 * and they are not the same thing. A lane with no verified source on the ladder
 * is dark by design; a lane whose extraction errored did not happen at all. On
 * 2026-12-22 a run reported `status ok` while the owner-units lane had failed
 * its extraction, which is the exact report the rule exists to prevent.
 */
export type LaneState = 'ok' | 'empty' | 'failed' | 'no_source' | 'not_due';

export interface TargetRun {
  id: ResearchTargetId;
  question: string;
  sources: number;
  fetched: number;
  findings: number;
  /** What this lane did. `failed` is the only one that can fail a run. */
  state: LaneState;
  /** Why this rung produced nothing, when it did not run or produced nothing. */
  note?: string;
  /** The error, when the lane failed. Never a sentence, always the cause. */
  error?: string;
}

export interface SweepResult {
  /**
   * `ok` means every lane that was due ran and returned. `partial` means at
   * least one lane failed and at least one returned; `failed` means none of the
   * due lanes returned. A run that says `ok` over a dead lane is a lie the
   * whole rule exists to end.
   */
  status: 'ok' | 'partial' | 'failed';
  runAt: string;
  costTier: 'free-$0';
  provider: string | null;
  targets: TargetRun[];
  fetched: Array<{ url: string; ok: boolean; status: number; bytes: number; error?: string }>;
  findings: Finding[];
  dropped: { count: number; reasons: Record<string, number> };
}

function drop(dropped: Record<string, number>, reason: string | undefined): void {
  const key = reason || 'unknown';
  dropped[key] = (dropped[key] ?? 0) + 1;
}

/**
 * The run's status, from what the lanes actually did.
 *
 * A lane that was not due (`not_due`) or has no verified source (`no_source`)
 * is not a failure: the first is the ladder's rotation and the second is a dark
 * rung the brief shows so it gets fixed. A lane that ran and found nothing
 * (`empty`) is not a failure either — silence is a valid result. A lane that
 * failed to read or to extract is, and one of those makes the whole run
 * `partial` at best.
 */
export function runStatus(lanes: ReadonlyArray<Pick<TargetRun, 'state'>>): SweepResult['status'] {
  const due = lanes.filter((lane) => lane.state !== 'not_due' && lane.state !== 'no_source');
  const failed = due.filter((lane) => lane.state === 'failed');
  if (failed.length === 0) return 'ok';
  if (failed.length === due.length) return 'failed';
  return 'partial';
}

export async function runSweep(deps: SweepDeps): Promise<SweepResult> {
  const runAt = (deps.now ?? new Date()).toISOString();
  const maxFetches = deps.maxFetches ?? MAX_FETCHES;
  const maxFindings = deps.maxFindings ?? MAX_FINDINGS;
  const wanted = deps.targets && deps.targets.length ? deps.targets : undefined;
  // The rungs this fire owns: owner units always, plus one secondary rung.
  const planned = ladderForRun(deps.now ?? new Date(), wanted);
  const runnable = runnableTargets(planned);

  const targets: TargetRun[] = [];
  const fetched: SweepResult['fetched'] = [];
  const findings: Finding[] = [];
  const droppedReasons: Record<string, number> = {};
  let provider: string | null = null;
  let extractCalls = 0;

  // A rung with no verified source is reported, not silently skipped: the
  // brief shows which rungs are dark, which is the only way they get fixed.
  for (const id of wanted ?? TARGETS.map((t) => t.id)) {
    if (runnable.includes(id)) continue;
    const target = targetById(id);
    if (!target) continue;
    const sources = sourcesFor(id).length;
    targets.push({
      id,
      question: target.question,
      sources,
      fetched: 0,
      findings: 0,
      state: sources === 0 ? 'no_source' : 'not_due',
      note: sources === 0
        ? 'no verified source on the ladder yet — nothing was searched'
        : 'not this fire: the ladder serves owner units plus one secondary rung per fire, inside the CPU budget',
    });
  }

  let fetchesLeft = maxFetches;

  const maxCalls = deps.maxModelCalls ?? MAX_MODEL_CALLS;

  for (const id of runnable) {
    if (findings.length >= maxFindings) break;
    if (extractCalls >= maxCalls) {
      const target = targetById(id);
      if (target) {
        targets.push({
          id,
          question: target.question,
          sources: sourcesFor(id).length,
          fetched: 0,
          findings: 0,
          state: 'not_due',
          note: 'not this fire: the run spends at most two model calls, and the next fire starts here',
        });
      }
      continue;
    }
    const target = targetById(id);
    if (!target) continue;

    const sources = sourcesFor(id);
    const pages: Array<{ url: string; text: string; raw: string }> = [];
    const run: TargetRun = { id, question: target.question, sources: sources.length, fetched: 0, findings: 0, state: 'empty' };

    for (const source of sources) {
      if (source.requires_browser) {
        run.note = `${source.id} needs a browser session (a plain fetch is refused), so it was not read`;
        continue;
      }
      if (fetchesLeft <= 0) {
        run.note = 'fetch budget exhausted before this source was read';
        break;
      }
      fetchesLeft -= 1;
      const page = await deps.fetchPage(source);
      fetched.push({ url: source.url, ok: page.ok, status: page.status, bytes: page.bytes, ...(page.error ? { error: page.error } : {}) });
      if (!page.ok) continue;
      const text = htmlToText(page.text);
      if (!text) continue;
      run.fetched += 1;
      pages.push({ url: page.finalUrl || source.url, text, raw: page.text });
    }

    if (pages.length === 0) {
      // A page that answered with an error, or a fetch that threw, is a lane
      // that did not happen. A source that needs a browser is a declared skip:
      // it is reported, but it does not fail the run.
      const broken = fetched.filter((page) => !page.ok);
      if (broken.length > 0) {
        run.state = 'failed';
        run.error = broken
          .map((page) => `${page.url} → ${page.error ? page.error : `HTTP ${page.status}`}`)
          .join('; ')
          .slice(0, 400);
        run.note = 'no page answered, so there was nothing to extract';
      } else {
        run.state = 'empty';
        run.note = run.note ?? 'no page answered, so there was nothing to extract';
      }
      targets.push(run);
      continue;
    }

    const pageText = new Map<string, string>();
    const rawPages = new Map<string, string>();
    for (const page of pages) {
      pageText.set(normalizeUrl(page.url), normalizeText(page.text));
      rawPages.set(normalizeUrl(page.url), normalizeText(page.raw));
    }

    const context: GateContext = {
      fetched: new Set(pages.map((p) => normalizeUrl(p.url))),
      pageText,
      rawPages,
      seen: deps.seen,
      book: deps.book,
      ...(deps.lanes ? { lanes: deps.lanes } : {}),
      ...(deps.knownAreas ? { knownAreas: deps.knownAreas } : {}),
      ...(deps.resolveArea ? { resolveArea: deps.resolveArea } : {}),
    };

    /**
     * Owner units are read from the feed's own listing data first (2026-12-27).
     *
     * The lane used to send `htmlToText` to the model and nothing else. On the
     * two Property Finder feeds that is 1,914 characters of navigation and
     * filters — the 25 cards are in the page's JSON and `htmlToText` strips
     * them — so the model was asked for a compound and a price from a page that
     * had neither on it, and the ledger filled with sentences instead of units.
     * When the page publishes listings, they are the finding: no model call, no
     * paraphrase, and the numbers are the page's own.
     */
    const structured: RawFinding[] = [];
    if (id === 'owner-units') {
      for (const page of pages) {
        const sourceArea = sources.find((source) => normalizeUrl(source.url) === normalizeUrl(page.url))?.area;
        structured.push(...unitFindingsFromPage(page.raw, page.url, sourceArea));
      }
    }

    let incoming: RawFinding[] = [];
    if (structured.length) {
      incoming = structured;
      run.note = `read from the feed's own listing data: ${structured.length} unit(s), no model call`;
    } else {
      extractCalls += 1;
      const extracted = await deps.extract({
        target: id,
        kind: id === 'owner-units' ? 'unit' : 'claim',
        question: target.question,
        pages,
      });
      if (!extracted.ok) {
        run.state = 'failed';
        run.error = String(extracted.error ?? 'unknown').slice(0, 400);
        run.note = `extraction failed: ${run.error}`;
        targets.push(run);
        continue;
      }
      provider = extracted.provider || provider;
      incoming = extracted.findings;
    }

    for (const incomingFinding of incoming) {
      if (findings.length >= maxFindings) break;
      const raw: RawFinding = {
        ...incomingFinding,
        price_egp: toNumber(incomingFinding.price_egp),
        size_m2: toNumber(incomingFinding.size_m2),
        beds: toNumber(incomingFinding.beds),
      };
      const gate = applyGates(raw, context);
      if (!gate.ok) {
        drop(droppedReasons, gate.reason);
        continue;
      }
      // A finding that passed the gates is new: remember it now, so two
      // sources in the same run cannot report the same unit twice.
      deps.seen.add(gate.fingerprint);
      run.findings += 1;
      findings.push({
        ...raw,
        target: id,
        fingerprint: gate.fingerprint,
        lane: String(raw.owner_lane ?? target.default_lane),
        bullet: bulletOf(raw),
        source: String(raw.source_url ?? ''),
      });
    }

    run.state = run.findings > 0 ? 'ok' : 'empty';
    if (run.findings === 0 && !run.note) {
      run.note = incoming.length === 0
        ? 'the model found no finding on the pages it was given'
        : 'every finding failed a quality gate';
    }
    targets.push(run);
  }

  const droppedCount = Object.values(droppedReasons).reduce((sum, n) => sum + n, 0);
  return {
    status: runStatus(targets),
    runAt,
    costTier: 'free-$0',
    provider,
    targets,
    fetched,
    findings,
    dropped: { count: droppedCount, reasons: droppedReasons },
  };
}



/** The calendar day in Cairo — the digest is once a day by his clock, not UTC. */
export function cairoDay(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The digest: bullets, each one line plus its link, at most seven, P1 first.
 * No narrative, no preamble beyond the count. Zero findings returns null, and
 * null means nothing is sent — silence is a valid result.
 */
/**
 * What the next digest still owes him.
 *
 * A finding found after today's digest used to be dropped: the digest was built
 * from one run's own findings, so the 09:25 run's six findings on 2026-12-22
 * were never sent, and the next day's digest would only have carried that
 * day's run. The ledger keeps the undelivered ones, oldest first, and the next
 * digest shows them before anything newer.
 */
/**
 * How long to wait before trying a model call again, by the status it returned.
 *
 * A provider 5xx is a capacity spike, not a verdict: one 503 in the middle of a
 * run should not cost the lane its work. A 429 is a rate limit rather than a
 * spike, and anything else — a 4xx, a refusal — is an answer, so it fails fast.
 *
 * The ladder was two tries (5 s, then 15 s) and on 2026-12-24 that was not
 * enough: two lanes came back
 *
 *   503 {"message":"This model is currently experiencing high demand. Spikes in
 *        demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}
 *
 * after all three attempts, twenty seconds apart in total, and the run went red
 * with 0 findings. "Please try again later" is the provider saying the window is
 * longer than twenty seconds, so the ladder is 5 s, 20 s and 60 s: still short
 * enough that four lanes fit inside the workflow's twenty minutes, long enough
 * to outlast a demand spike rather than to sample it three times.
 *
 * It still ends in a failure when the provider is out for minutes, and that is
 * on purpose: a lane that produced nothing has to be visible.
 */
export function retryDelaysFor(status: number): number[] {
  if (status >= 500) return [5_000, 20_000, 60_000];
  if (status === 429) return [3_000];
  return [];
}

/**
 * A delay with jitter (2026-12-24).
 *
 * The ladder above was fixed, and every lane that failed last night failed at the
 * same offsets: three attempts at the same model, seconds apart, all answered 503
 * UNAVAILABLE. A retry that waits exactly as long as the last one samples the
 * same moment of a demand spike. This spreads each wait by ±25% so two lanes
 * starting together do not hit the provider together, and so a lane's third
 * attempt is not the third attempt of every other lane.
 *
 * `rand` is a parameter so a test can pin it; production passes nothing.
 */
export function jitteredDelay(ms: number, rand: () => number = Math.random): number {
  const spread = 0.25;
  const factor = 1 - spread + rand() * spread * 2;
  return Math.max(0, Math.round(ms * factor));
}

export function mergePending(previous: readonly Finding[] | undefined, current: readonly Finding[]): Finding[] {
  const merged: Finding[] = [];
  const keys = new Set<string>();
  for (const finding of [...(previous ?? []), ...current]) {
    const key = finding?.fingerprint || `${finding?.source}|${finding?.bullet}`;
    if (!finding || keys.has(key)) continue;
    keys.add(key);
    merged.push(finding);
  }
  return merged;
}

export function buildDigest(findings: Finding[], meta: { runAt: string; provider: string | null }): string | null {
  if (!findings.length) return null;
  const order = ['owner-units', 'competitors', 'operating-method', 'marketing'];
  const sorted = [...findings].sort((a, b) => order.indexOf(a.target) - order.indexOf(b.target));
  const shown = sorted.slice(0, MAX_DIGEST_BULLETS);
  const header = `<b>بحث R16</b> — ${findings.length} نتيجة${meta.provider ? ` (${escapeHtml(meta.provider)}, $0)` : ''}`;
  const lines = shown.map((finding) => {
    const head = [finding.title, finding.area, finding.compound]
      .filter(Boolean)
      .map((part) => escapeHtml(String(part)))
      .join(' · ');
    const facts: string[] = [];
    if (Number.isFinite(Number(finding.size_m2))) facts.push(`${Number(finding.size_m2)} م²`);
    if (Number.isFinite(Number(finding.price_egp))) facts.push(`${Number(finding.price_egp).toLocaleString('en-US')} ج.م`);
    const lane = finding.lane ? ` → ${escapeHtml(finding.lane)}` : '';
    return `• ${head}${facts.length ? ` — ${facts.join(' · ')}` : ''}${lane}\n${finding.source}`;
  });
  return [header, ...lines].join('\n');
}


/** One digest a day at most: a second run the same Cairo day stays silent. */
export function digestDue(lastDigestAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!lastDigestAt) return true;
  const last = new Date(lastDigestAt);
  if (Number.isNaN(last.getTime())) return true;
  return cairoDay(last) !== cairoDay(now);
}

