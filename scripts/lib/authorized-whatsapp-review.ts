import { createHash, createHmac, randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { normalizeEgyptianPhone } from '../../apps/sierra-estates-realty/lib/utils/phone';

const require = createRequire(import.meta.url);
const { isOptOutText } = require('../../workflows/lib/opt-out-guard.js') as {
  isOptOutText: (text: string) => boolean;
};

const MESSAGE_HEADER =
  /^(?:\[?(\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}[,\s]+\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202F\u00A0]*[APap][Mm])?)\]?[\s\-:]+)([^:]+?):\s*(.*)$/;
const PRICE_NUMBER = '([0-9]+(?:[.,][0-9]+)?)';
const PRICE_UNIT = '(million|مليون|thousand|ألف|الف|k|egp|جنيه(?:ات)?|usd|دولار|\\$)';
const PRICE_CONTEXT_UNIT = '(million|مليون|thousand|ألف|الف|k|m|egp|جنيه(?:ات)?|usd|دولار|\\$)';
const PRICE_CURRENCY_SUFFIX = '(?:\\s*(?:EGP|USD|جنيه(?:ات)?|دولار))?';
const PRICE_CONTEXT =
  '(?:price|total|rent|السعر|سعر|مطلوب|اجمالي|إجمالي|الايجار|الإيجار)';
const KNOWN_COMPOUNDS = [
  { label: 'Mivida', aliases: ['ميفيدا', 'mivida', 'mevida'] },
  { label: 'Mountain View Hyde Park', aliases: ['ماونتن فيو هايد بارك', 'ماونتن فيو هيد بارك', 'mv hp', 'mountain view hyde park'] },
  { label: 'Hyde Park', aliases: ['هايد بارك', 'هايدبارك', 'hyde park', 'hydepark'] },
  { label: 'Fifth Square', aliases: ['فيفث سكوير', 'المراسم', 'fifth square', 'marasem', '5th square'] },
  { label: 'Palm Hills New Cairo', aliases: ['بالم هيلز', 'palm hills new cairo', 'pk1', 'pk2'] },
  { label: 'Madinaty', aliases: ['مدينتي', 'madinaty'] },
  { label: 'Al Rehab', aliases: ['الرحاب', 'rehab', 'al rehab'] },
  { label: 'Beit El Watan', aliases: ['بيت الوطن', 'بيت وطن', 'beit el watan', 'beit watan'] },
  { label: 'Eastown Sodic', aliases: ['ايست تاون', 'ايستاون', 'eastown'] },
  { label: 'Villette Sodic', aliases: ['فيليت', 'villette'] },
  { label: 'Sarai', aliases: ['سراي', 'sarai'] },
  { label: 'Al Burouj', aliases: ['البروج', 'al burouj', 'burouj'] },
  { label: 'Swan Lake', aliases: ['سوان ليك', 'swan lake', 'swanlake'] },
  { label: 'Oriana', aliases: ['اوريانا', 'oriana'] },
  { label: 'Cairo Festival City', aliases: ['كايرو فيستيفال', 'cfc', 'cairo festival city'] },
  { label: 'The Waterway', aliases: ['ووتر واي', 'waterway', 'the waterway'] },
  { label: 'Azzar', aliases: ['ازار', 'azzar'] },
  { label: 'Al Narges', aliases: ['النرجس', 'narges'] },
  { label: 'Al Yasmeen', aliases: ['الياسمين', 'yasmeen'] },
  { label: 'Al Banafsaj', aliases: ['البنفسج', 'banafsaj'] },
  { label: 'The Address', aliases: ['the address', 'ذا ادرس', 'الادرس'] },
  { label: 'Lake View Residence', aliases: ['lake view', 'lake view residence', 'ليك فيو'] },
];

export interface ParsedWhatsAppMessage {
  timestamp: string;
  sender: string;
  text: string;
}

export interface SourceReference {
  fileSha256: string;
  messageIndex: number;
  timestamp: string;
}

export interface PropertyFacts {
  compound: string | null;
  propertyType: 'apartment' | 'villa' | 'townhouse' | 'twin_house' | 'duplex' | 'penthouse' | 'studio' | null;
  dealType: 'sale' | 'rent' | null;
  price: { amount: number; currency: 'EGP' | 'USD' | null } | null;
  areaSqm: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  availability: 'available' | 'unavailable' | 'sold' | 'rented' | null;
}

interface ReviewCandidate {
  schemaVersion: 1;
  recordType: 'property_candidate';
  candidateId: string;
  sources: SourceReference[];
  participantTokens: Array<{
    token: string;
    contactPolicy: 'unverified' | 'opt_out_signal';
  }>;
  facts: PropertyFacts;
  evidenceFields: string[];
  unresolvedFields: string[];
  consentState: 'unverified';
  reviewStatus: 'needs_human_review';
}

interface OptOutSignal {
  schemaVersion: 1;
  recordType: 'opt_out_signal';
  recordId: string;
  participantToken: string | null;
  sources: SourceReference[];
  contactPolicy: 'opt_out_signal';
  consentState: 'unverified';
  reviewStatus: 'needs_human_review';
}

export type ReviewRecord = ReviewCandidate | OptOutSignal;

function toWesternDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

function normalizedText(value: string): string {
  return value.replace(/[\u200E\u200F\u202A-\u202E\uFEFF]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function hmac(key: Buffer, value: string): string {
  return createHmac('sha256', key).update(value).digest('hex');
}

function sourceKey(source: SourceReference): string {
  return `${source.fileSha256}:${source.messageIndex}`;
}

function addSource(sources: SourceReference[], source: SourceReference): void {
  if (!sources.some((item) => sourceKey(item) === sourceKey(source))) sources.push(source);
}

export function parseWhatsAppTextExport(contents: string): ParsedWhatsAppMessage[] {
  const cleaned = contents.replace(/^\uFEFF/, '');
  const messages: ParsedWhatsAppMessage[] = [];
  let current: ParsedWhatsAppMessage | null = null;

  for (const line of cleaned.split(/\r?\n/)) {
    const match = line.match(MESSAGE_HEADER);
    if (match) {
      if (current) messages.push(current);
      current = {
        timestamp: match[1].replace(/[\u202F\u00A0]/g, ' ').trim(),
        sender: match[2].trim(),
        text: match[3],
      };
    } else if (current) {
      current.text += `\n${line}`;
    }
  }

  if (current) messages.push(current);
  return messages;
}

function classifyPropertyType(text: string): {
  value: PropertyFacts['propertyType'];
  conflict: boolean;
} {
  const value = text.toLowerCase();
  const types: Array<NonNullable<PropertyFacts['propertyType']>> = [];
  if (/فيلا|villa/.test(value)) types.push('villa');
  if (/توين\s*هاوس|twin\s*house|twinhouse/.test(value)) types.push('twin_house');
  if (/تاون\s*هاوس|town\s*house|townhouse/.test(value)) types.push('townhouse');
  if (/دوبلكس|duplex/.test(value)) types.push('duplex');
  if (/بنتهاوس|روف|penthouse/.test(value)) types.push('penthouse');
  if (/استوديو|studio/.test(value)) types.push('studio');
  if (/شقة|شقه|apartment|flat/.test(value)) types.push('apartment');
  const unique = [...new Set(types)];
  return { value: unique.length === 1 ? unique[0] : null, conflict: unique.length > 1 };
}

function classifyDealType(text: string): { value: PropertyFacts['dealType']; conflict: boolean } {
  const value = text.toLowerCase();
  const rent = /للإيجار|للايجار|للتأجير|ايجار|إيجار|\brent\b|monthly|yearly|lease/i.test(value);
  const sale = /للبيع|بيع|\bsale\b|\bresale\b|تنازل/i.test(value);
  return { value: rent === sale ? null : rent ? 'rent' : 'sale', conflict: rent && sale };
}

function parsePrice(text: string): {
  value: PropertyFacts['price'];
  conflict: boolean;
} {
  const western = toWesternDigits(text);
  const matches: Array<{ amount: number; currency: 'EGP' | 'USD' | null }> = [];
  let invalidAmount = false;
  const patterns = [
    new RegExp(
      `${PRICE_CONTEXT}\\s*[:=]?\\s*(EGP|USD|\\$)?\\s*${PRICE_NUMBER}\\s*${PRICE_CONTEXT_UNIT}?${PRICE_CURRENCY_SUFFIX}`,
      'giu',
    ),
    new RegExp(`${PRICE_NUMBER}\\s*${PRICE_UNIT}${PRICE_CURRENCY_SUFFIX}`, 'giu'),
  ];

  for (const pattern of patterns) {
    for (const match of western.matchAll(pattern)) {
      const groups = match.slice(1);
      const hasContext = pattern.source.startsWith(PRICE_CONTEXT);
      const prefixCurrency = hasContext ? groups[0] : undefined;
      const numberText = hasContext ? groups[1] : groups[0];
      const unit = hasContext ? groups[2] : groups[1];
      if (!numberText) continue;

      const matchText = match[0].toLowerCase();
      let amount = parseStrictNumber(numberText);
      if (amount === null || amount <= 0) {
        invalidAmount = true;
        continue;
      }
      const normalizedUnit = String(unit || '').toLowerCase();
      if (/million|مليون|^m$/.test(normalizedUnit)) amount *= 1_000_000;
      else if (/thousand|ألف|الف|^k$/.test(normalizedUnit)) amount *= 1_000;

      const unitCurrency = /egp|جنيه/.test(matchText)
        ? 'EGP'
        : /usd|دولار|\$/.test(matchText)
          ? 'USD'
          : null;
      const prefix = String(prefixCurrency || '').toUpperCase();
      const prefixValue = prefix === 'EGP' ? 'EGP' : prefix === 'USD' || prefix === '$' ? 'USD' : null;
      if (unitCurrency && prefixValue && unitCurrency !== prefixValue) {
        return { value: null, conflict: true };
      }
      matches.push({ amount: Math.round(amount * 100) / 100, currency: unitCurrency || prefixValue });
    }
  }

  const unique = new Map(matches.map((item) => [`${item.amount}:${item.currency || ''}`, item]));
  if (unique.size > 1 || invalidAmount) return { value: null, conflict: true };
  return { value: unique.values().next().value || null, conflict: false };
}

function parseStrictNumber(value: string): number | null {
  if (value.includes(',') && !/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  if (/^01[0125]\d{8}$/.test(digits)) return null;
  if (digits.length >= 9 && digits.length <= 15) return null;
  const parsed = Number(value.replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseCount(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 20 ? parsed : null;
}

export function extractPropertyFacts(text: string): {
  facts: PropertyFacts;
  evidenceFields: string[];
  unresolvedFields: string[];
  isCandidate: boolean;
} {
  const western = toWesternDigits(text);
  const propertyTypeResult = classifyPropertyType(western);
  const deal = classifyDealType(western);
  const price = parsePrice(western);
  const compoundMatch = western.match(/(?:كمبوند|compound)\s*[:：]\s*([^\r\n,،;؛|]{2,40})/iu);
  const compoundText = compoundMatch?.[1]?.trim().replace(/\s+/g, ' ').replace(/[.،,;؛]+$/g, '').toLowerCase() || '';
  const compound = KNOWN_COMPOUNDS.find((item) =>
    item.aliases.some((alias) => compoundText.includes(alias.toLowerCase())),
  )?.label || null;

  const areaMatch = western.match(/(?:مساحة|مساحه|area)?\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:متر|sqm|m2|m²)/i);
  const bedroomMatch = western.match(/(\d+)\s*(?:غرف|غرفة|bedrooms?|beds?)/i);
  const bathroomMatch = western.match(/(\d+)\s*(?:حمام|حمامات|bathrooms?|baths?)/i);

  const availabilitySignals: NonNullable<PropertyFacts['availability']>[] = [];
  if (/\bsold\b|اتباعت|تم البيع/i.test(western)) availabilitySignals.push('sold');
  if (/اتأجرت|تم التأجير|\brented\b/i.test(western)) availabilitySignals.push('rented');
  if (/غير متاح|not available/i.test(western)) availabilitySignals.push('unavailable');
  else if (/متاح|متاحة|\bavailable\b/i.test(western)) availabilitySignals.push('available');
  const uniqueAvailability = [...new Set(availabilitySignals)];
  const availability = uniqueAvailability.length === 1 ? uniqueAvailability[0] : null;

  const facts: PropertyFacts = {
    compound,
    propertyType: propertyTypeResult.value,
    dealType: deal.value,
    price: price.value,
    areaSqm: areaMatch ? parseStrictNumber(areaMatch[1]) : null,
    bedrooms: bedroomMatch ? parseCount(bedroomMatch[1]) : null,
    bathrooms: bathroomMatch ? parseCount(bathroomMatch[1]) : null,
    availability,
  };

  const evidenceFields = Object.entries(facts)
    .filter(([, value]) => value !== null)
    .map(([field]) => field);
  const unresolvedFields: string[] = [];
  if (deal.conflict) unresolvedFields.push('dealType');
  if (propertyTypeResult.conflict) unresolvedFields.push('propertyType');
  if (price.conflict) unresolvedFields.push('price');
  if (compoundMatch && !compound) unresolvedFields.push('compound');
  if (areaMatch && facts.areaSqm === null) unresolvedFields.push('areaSqm');
  if (bedroomMatch && facts.bedrooms === null) unresolvedFields.push('bedrooms');
  if (bathroomMatch && facts.bathrooms === null) unresolvedFields.push('bathrooms');
  if (uniqueAvailability.length > 1) unresolvedFields.push('availability');

  const hasListingIntent = facts.dealType !== null || propertyTypeResult.value !== null ||
    deal.conflict || propertyTypeResult.conflict;
  const hasListingDetail = facts.price !== null || facts.areaSqm !== null ||
    facts.bedrooms !== null || facts.bathrooms !== null || compound !== null;

  return { facts, evidenceFields, unresolvedFields, isCandidate: hasListingIntent && hasListingDetail };
}

function participantToken(sender: string, key: Buffer): string | null {
  const value = sender.trim();
  if (!value) return null;
  const phone = normalizeEgyptianPhone(value);
  const identity = phone ? `phone:${phone}` : `sender:${normalizedText(value)}`;
  if (!identity.endsWith(':')) return `pt_${hmac(key, identity)}`;
  return null;
}

export function buildReviewRecords(
  messages: ParsedWhatsAppMessage[],
  fileSha256: string,
  key: Buffer,
  previouslyOptedOutTokens: ReadonlySet<string> = new Set(),
): ReviewRecord[] {
  const candidates = new Map<string, ReviewCandidate>();
  const optOuts = new Map<string, OptOutSignal>();
  const optedOutTokens = new Set(previouslyOptedOutTokens);

  messages.forEach((message, index) => {
    const source: SourceReference = {
      fileSha256,
      messageIndex: index + 1,
      timestamp: message.timestamp,
    };
    const token = participantToken(message.sender, key);
    const optOut = isOptOutText(message.text);
    const canonicalMessage = normalizedText(message.text);

    if (optOut) {
      if (token) optedOutTokens.add(token);
      const recordId = hmac(key, `opt-out-v1:${token || 'unattributed'}:${canonicalMessage}`);
      const record = optOuts.get(recordId) || {
        schemaVersion: 1,
        recordType: 'opt_out_signal',
        recordId,
        participantToken: token,
        sources: [],
        contactPolicy: 'opt_out_signal',
        consentState: 'unverified',
        reviewStatus: 'needs_human_review',
      };
      addSource(record.sources, source);
      optOuts.set(recordId, record);
    }

    const extracted = extractPropertyFacts(message.text);
    if (!extracted.isCandidate) return;

    const candidateId = hmac(key, `property-candidate-v1:${canonicalMessage}`);
    const candidate = candidates.get(candidateId) || {
      schemaVersion: 1,
      recordType: 'property_candidate',
      candidateId,
      sources: [],
      participantTokens: [],
      facts: extracted.facts,
      evidenceFields: extracted.evidenceFields,
      unresolvedFields: extracted.unresolvedFields,
      consentState: 'unverified',
      reviewStatus: 'needs_human_review',
    };
    addSource(candidate.sources, source);
    if (token && !candidate.participantTokens.some((participant) => participant.token === token)) {
      candidate.participantTokens.push({
        token,
        contactPolicy: optedOutTokens.has(token) ? 'opt_out_signal' : 'unverified',
      });
    }
    candidates.set(candidateId, candidate);
  });

  for (const candidate of candidates.values()) {
    candidate.participantTokens = candidate.participantTokens.map((participant) => ({
      ...participant,
      contactPolicy: optedOutTokens.has(participant.token) ? 'opt_out_signal' : participant.contactPolicy,
    }));
  }

  return [...candidates.values(), ...optOuts.values()].sort((left, right) => {
    const leftIndex = left.sources[0]?.messageIndex || 0;
    const rightIndex = right.sources[0]?.messageIndex || 0;
    return leftIndex - rightIndex || left.recordType.localeCompare(right.recordType);
  });
}

export function getDefaultStateDirectory(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): string {
  if (platform === 'win32') {
    return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Sierra Estates', 'Import Review');
  }
  if (env.XDG_STATE_HOME) return path.join(env.XDG_STATE_HOME, 'sierra-estates', 'import-review');
  return path.join(home, '.local', 'state', 'sierra-estates', 'import-review');
}

export function getOrCreateLocalKey(stateDirectory: string): Buffer {
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  const keyPath = path.join(stateDirectory, 'whatsapp-review.hmac-key');
  try {
    writeFileSync(keyPath, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }

  const keyStat = lstatSync(keyPath);
  if (!keyStat.isFile() || keyStat.isSymbolicLink()) throw new Error('Local review key must be a regular file.');
  chmodSync(keyPath, 0o600);
  const encoded = readFileSync(keyPath, 'utf8').trim();
  if (!/^[a-f0-9]{64}$/i.test(encoded)) throw new Error('Local review key has an invalid format.');
  return Buffer.from(encoded, 'hex');
}

export function createReviewRecords(
  contents: Buffer,
  key: Buffer,
  previouslyOptedOutTokens: ReadonlySet<string> = new Set(),
): ReviewRecord[] {
  const fileSha256 = createHash('sha256').update(contents).digest('hex');
  const messages = parseWhatsAppTextExport(contents.toString('utf8'));
  if (messages.length === 0) throw new Error('No supported WhatsApp text-export messages were found.');
  return buildReviewRecords(messages, fileSha256, key, previouslyOptedOutTokens);
}

export function writeReviewRecords(outputPath: string, records: ReviewRecord[]): void {
  const serialized = records.map((record) => JSON.stringify(record)).join('\n');
  const contents = serialized ? `${serialized}\n` : '';
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 });
  writeFileSync(outputPath, contents, { flag: 'wx', mode: 0o600 });
}

function loadLocalOptOutTokens(stateDirectory: string): Set<string> {
  const ledgerPath = path.join(stateDirectory, 'opt-out-tokens.jsonl');
  let contents: string;
  try {
    const stat = lstatSync(ledgerPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error('Local opt-out ledger must be a regular file.');
    }
    contents = readFileSync(ledgerPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
    throw error;
  }

  const tokens = new Set<string>();
  for (const [index, line] of contents.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let record: { schemaVersion?: number; participantToken?: string };
    try {
      record = JSON.parse(line) as typeof record;
    } catch {
      throw new Error(`Local opt-out ledger has invalid JSON on line ${index + 1}.`);
    }
    const token = record.participantToken;
    if (record.schemaVersion !== 1 || !token || !/^pt_[a-f0-9]{64}$/i.test(token)) {
      throw new Error(`Local opt-out ledger has an invalid record on line ${index + 1}.`);
    }
    tokens.add(token);
  }
  return tokens;
}

function persistNewOptOutTokens(
  stateDirectory: string,
  records: ReviewRecord[],
  existingTokens: ReadonlySet<string>,
): void {
  const newSignals = new Map<string, SourceReference[]>();
  for (const record of records) {
    if (record.recordType !== 'opt_out_signal' || !record.participantToken || existingTokens.has(record.participantToken)) {
      continue;
    }
    const sources = newSignals.get(record.participantToken) || [];
    for (const source of record.sources) addSource(sources, source);
    newSignals.set(record.participantToken, sources);
  }
  if (newSignals.size === 0) return;

  const ledgerPath = path.join(stateDirectory, 'opt-out-tokens.jsonl');
  try {
    const stat = lstatSync(ledgerPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error('Local opt-out ledger must be a regular file.');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const lines = [...newSignals].map(([participantToken, sources]) => JSON.stringify({
    schemaVersion: 1,
    participantToken,
    sources,
  }));
  appendFileSync(ledgerPath, `${lines.join('\n')}\n`, { mode: 0o600 });
  chmodSync(ledgerPath, 0o600);
}

export function importAuthorizedExport(options: {
  inputPath: string;
  outputPath: string;
  authorized: boolean;
  stateDirectory?: string;
}): { candidates: number; optOutSignals: number; outputPath: string } {
  if (!options.authorized) {
    throw new Error('Explicit local-export authorization is required before processing.');
  }

  const inputPath = path.resolve(options.inputPath);
  const outputPath = path.resolve(options.outputPath);
  if (process.platform === 'win32' && (inputPath.startsWith('\\\\') || outputPath.startsWith('\\\\'))) {
    throw new Error('Network share paths are not supported; use a local file path.');
  }
  if (inputPath === outputPath) throw new Error('Input and output paths must be different.');
  if (path.extname(inputPath).toLowerCase() !== '.txt') {
    throw new Error('Only an explicitly selected WhatsApp .txt export is supported.');
  }
  if (path.extname(outputPath).toLowerCase() !== '.jsonl') {
    throw new Error('The review output path must use the .jsonl extension.');
  }

  const inputStat = lstatSync(inputPath);
  if (!inputStat.isFile() || inputStat.isSymbolicLink()) {
    throw new Error('The selected input must be a regular local file.');
  }

  const contents = readFileSync(inputPath);
  const stateDirectory = options.stateDirectory || getDefaultStateDirectory();
  const key = getOrCreateLocalKey(stateDirectory);
  const existingOptOutTokens = loadLocalOptOutTokens(stateDirectory);
  const records = createReviewRecords(contents, key, existingOptOutTokens);
  writeReviewRecords(outputPath, records);
  try {
    persistNewOptOutTokens(stateDirectory, records, existingOptOutTokens);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    throw new Error(`Review output was written, but local opt-out state could not be persisted: ${reason}`);
  }

  return {
    candidates: records.filter((record) => record.recordType === 'property_candidate').length,
    optOutSignals: records.filter((record) => record.recordType === 'opt_out_signal').length,
    outputPath,
  };
}
