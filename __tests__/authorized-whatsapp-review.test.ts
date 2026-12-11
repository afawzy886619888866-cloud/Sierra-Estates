import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseArgs } from '../scripts/import-authorized-whatsapp-review';
import {
  buildReviewRecords,
  createReviewRecords,
  extractPropertyFacts,
  getOrCreateLocalKey,
  importAuthorizedExport,
  parseWhatsAppTextExport,
  type ParsedWhatsAppMessage,
} from '../scripts/lib/authorized-whatsapp-review';

const temporaryDirectories: string[] = [];

function makeTempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'sierra-whatsapp-review-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('authorized WhatsApp review importer', () => {
  it('parses supported headers and joins multiline message bodies', () => {
    const messages = parseWhatsAppTextExport(
      '[10/24/26, 1:45:12 PM] Ahmed: شقة للبيع\nتفاصيل 120 متر\n' +
      '5/15/25, 5:58 PM - Broker: Apartment for rent',
    );

    expect(messages).toEqual([
      { timestamp: '10/24/26, 1:45:12 PM', sender: 'Ahmed', text: 'شقة للبيع\nتفاصيل 120 متر' },
      { timestamp: '5/15/25, 5:58 PM', sender: 'Broker', text: 'Apartment for rent' },
    ]);
  });

  it('keeps facts unknown unless explicit evidence is present', () => {
    const result = extractPropertyFacts('شقة للبيع، السعر 12 مليون جنيه، المساحة 140 متر، 3 غرف');

    expect(result.isCandidate).toBe(true);
    expect(result.facts).toEqual({
      compound: null,
      propertyType: 'apartment',
      dealType: 'sale',
      price: { amount: 12_000_000, currency: 'EGP' },
      areaSqm: 140,
      bedrooms: 3,
      bathrooms: null,
      availability: null,
    });

    const unknown = extractPropertyFacts('شقة للبيع في كمبوند: ميفيدا');
    expect(unknown.facts.price).toBeNull();
    expect(unknown.facts.areaSqm).toBeNull();
    expect(unknown.facts.bedrooms).toBeNull();
    expect(unknown.facts.bathrooms).toBeNull();
    expect(unknown.facts.compound).toBe('Mivida');

    const unrecognizedCompound = extractPropertyFacts('Apartment for sale, compound: Ahmed 01012345678');
    expect(unrecognizedCompound.facts.compound).toBeNull();
    expect(unrecognizedCompound.unresolvedFields).toContain('compound');

    const phoneAsPrice = extractPropertyFacts('Apartment for sale, price 201012345678 EGP');
    expect(phoneAsPrice.facts.price).toBeNull();
    expect(phoneAsPrice.unresolvedFields).toContain('price');
  });

  it('quarantines conflicting deal and price signals for human review', () => {
    const result = extractPropertyFacts('Apartment for sale and rent, price 50k or 70k');
    const ambiguous = extractPropertyFacts('Apartment for sale, area 100m2, price 1,5m');
    const conflictingTypes = extractPropertyFacts('Apartment or villa for sale, price 12m');
    const conflictingAvailability = extractPropertyFacts('Apartment for sale, price 12m, available or sold');

    expect(result.facts.dealType).toBeNull();
    expect(result.facts.price).toBeNull();
    expect(result.unresolvedFields).toEqual(expect.arrayContaining(['dealType', 'price']));
    expect(ambiguous.facts.areaSqm).toBe(100);
    expect(ambiguous.facts.price).toBeNull();
    expect(ambiguous.unresolvedFields).toContain('price');
    expect(conflictingTypes.facts.propertyType).toBeNull();
    expect(conflictingTypes.unresolvedFields).toContain('propertyType');
    expect(conflictingAvailability.facts.availability).toBeNull();
    expect(conflictingAvailability.unresolvedFields).toContain('availability');
  });

  it('stores no raw names, phones, or message text and preserves opt-out signals by keyed token', () => {
    const key = Buffer.alloc(32, 7);
    const messages: ParsedWhatsAppMessage[] = [
      {
        timestamp: '01/02/26, 10:00 AM',
        sender: 'Ahmed 01012345678',
        text: 'شقة للبيع السعر 5 مليون، أحمد 01012345678',
      },
      {
        timestamp: '01/02/26, 10:01 AM',
        sender: 'Ahmed 01012345678',
        text: 'Stop, unsubscribe',
      },
    ];

    const records = buildReviewRecords(messages, 'f'.repeat(64), key);
    const serialized = JSON.stringify(records);
    const candidate = records.find((record) => record.recordType === 'property_candidate');
    const optOut = records.find((record) => record.recordType === 'opt_out_signal');

    expect(serialized).not.toContain('Ahmed');
    expect(serialized).not.toContain('01012345678');
    expect(serialized).not.toContain('شقة للبيع');
    expect(candidate?.recordType).toBe('property_candidate');
    if (candidate?.recordType === 'property_candidate') {
      expect(candidate.participantTokens[0]?.contactPolicy).toBe('opt_out_signal');
      expect(candidate.consentState).toBe('unverified');
      expect(candidate.reviewStatus).toBe('needs_human_review');
    }
    expect(optOut?.recordType).toBe('opt_out_signal');
  });

  it('deduplicates repeated listing messages while retaining each source reference', () => {
    const text = 'Apartment for sale, price 5m, area 120 sqm';
    const records = buildReviewRecords([
      { timestamp: '01/02/26, 10:00 AM', sender: 'Broker One', text },
      { timestamp: '01/03/26, 10:00 AM', sender: 'Broker Two', text },
    ], 'a'.repeat(64), Buffer.alloc(32, 9));
    const candidates = records.filter((record) => record.recordType === 'property_candidate');

    expect(candidates).toHaveLength(1);
    if (candidates[0]?.recordType === 'property_candidate') {
      expect(candidates[0].sources).toHaveLength(2);
      expect(candidates[0].participantTokens).toHaveLength(2);
    }
  });

  it('requires explicit authorization before reading and never overwrites review output', () => {
    const directory = makeTempDirectory();
    const inputPath = path.join(directory, 'chat.txt');
    const outputPath = path.join(directory, 'review.jsonl');
    const stateDirectory = path.join(directory, 'state');
    writeFileSync(inputPath, '1/2/26, 10:00 AM - Broker: Apartment for sale, price 5m');

    expect(() => importAuthorizedExport({
      inputPath: path.join(directory, 'missing.txt'),
      outputPath,
      authorized: false,
      stateDirectory,
    })).toThrow(/authorization is required/i);

    const result = importAuthorizedExport({
      inputPath,
      outputPath,
      authorized: true,
      stateDirectory,
    });
    expect(result.candidates).toBe(1);
    if (process.platform !== 'win32') {
      expect(statSync(outputPath).mode & 0o777).toBe(0o600);
    } else {
      expect(statSync(outputPath).isFile()).toBe(true);
    }
    expect(readFileSync(outputPath, 'utf8')).toContain('"reviewStatus":"needs_human_review"');
    expect(() => importAuthorizedExport({
      inputPath,
      outputPath,
      authorized: true,
      stateDirectory,
    })).toThrow();
  });

  it('carries reviewed opt-out signals into later imports without storing identifiers', () => {
    const directory = makeTempDirectory();
    const inputPath = path.join(directory, 'first.txt');
    const firstOutput = path.join(directory, 'first.jsonl');
    const secondInput = path.join(directory, 'second.txt');
    const secondOutput = path.join(directory, 'second.jsonl');
    const stateDirectory = path.join(directory, 'state');
    writeFileSync(inputPath, '1/2/26, 10:00 AM - Broker 01012345678: Stop, unsubscribe');
    writeFileSync(secondInput, '1/3/26, 10:00 AM - Broker 01012345678: Apartment for sale, price 5m');

    importAuthorizedExport({ inputPath, outputPath: firstOutput, authorized: true, stateDirectory });
    importAuthorizedExport({ inputPath: secondInput, outputPath: secondOutput, authorized: true, stateDirectory });

    const output = readFileSync(secondOutput, 'utf8');
    const ledger = readFileSync(path.join(stateDirectory, 'opt-out-tokens.jsonl'), 'utf8');
    expect(output).toContain('"contactPolicy":"opt_out_signal"');
    expect(ledger).not.toContain('Broker');
    expect(ledger).not.toContain('01012345678');
    expect(ledger).toMatch(/"participantToken":"pt_[a-f0-9]{64}"/);
  });

  it('keeps the keyed pseudonym stable locally and refuses malformed export inputs', () => {
    const directory = makeTempDirectory();
    const firstKey = getOrCreateLocalKey(directory);
    const secondKey = getOrCreateLocalKey(directory);
    expect(firstKey.equals(secondKey)).toBe(true);

    expect(() => createReviewRecords(Buffer.from('not a WhatsApp export'), firstKey))
      .toThrow(/no supported WhatsApp/i);
    expect(() => importAuthorizedExport({
      inputPath: path.join(directory, 'export.zip'),
      outputPath: path.join(directory, 'review.jsonl'),
      authorized: true,
      stateDirectory: directory,
    })).toThrow(/only an explicitly selected WhatsApp \.txt export/i);
    if (process.platform === 'win32') {
      expect(() => importAuthorizedExport({
        inputPath: '\\\\server\\share\\chat.txt',
        outputPath: path.join(directory, 'review.jsonl'),
        authorized: true,
        stateDirectory: directory,
      })).toThrow(/network share paths are not supported/i);
    }
    expect(() => parseArgs(['--file', 'chat.txt', '--out', 'review.jsonl']))
      .toThrow(/authorized-export/i);
    expect(() => parseArgs(['--authorized-export', '--file', 'chat.txt']))
      .toThrow(/both --file and --out/i);
    expect(parseArgs(['--authorized-export', '--file', 'chat.txt', '--out', 'review.jsonl']).authorized)
      .toBe(true);
  });
});
