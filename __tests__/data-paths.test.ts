/**
 * Data paths: README.md declares, for every kind of data this system handles,
 * the route it takes: source, receiver, table, the field that decides where it
 * lands, and what reads it back out. This test holds the code to those names.
 *
 * Three guards and one behavioural block:
 *
 *   A. INBOUND  Every declared receiver still writes the table the brief says,
 *               through the writer the brief names, and writes no *other*
 *               declared table than the ones declared for it. A receiver that
 *               quietly starts writing somewhere else fails here.
 *
 *   B. OUTBOUND Every declared table is custodied by exactly one owner in
 *               `.github/agents/roster.yml`, and every declared receiver sits
 *               inside a path that roster assigns to somebody. The receivers
 *               the roster does not cover are listed by name, with the reason,
 *               so the gap is visible instead of hidden. A new unowned receiver
 *               fails here.
 *
 *   C. PRIVACY  Nothing on the public render surface reads an owner or broker
 *               phone column. Owner and broker numbers never reach a browser.
 *
 *   D. BEHAVIOUR The pure mappers behind the direct-intake path are executed,
 *               not grepped: a representative message in, the routing and the
 *               columns out.
 *
 * The roster is the single list of who owns what. This file reads it; it does
 * not keep a second copy of it.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, it, expect } from 'vitest';

import { loadOwnership, loadRoster } from '../ops/owners/lib/roster.mjs';
import {
  EasyListingValidationError,
  parseEasyListing,
  toPayload,
} from '../apps/sierra-estates-realty/lib/server/easy-listing';
import { normalizeEgyptianPhone } from '../apps/sierra-estates-realty/lib/utils/phone';

const ROOT = path.resolve(__dirname, '..');
const README = path.join(ROOT, 'README.md');

const ownership = loadOwnership(ROOT);
const roster = loadRoster(ROOT);

/* ────────────────────────────────────────────────────────────────────────────
 * The declared tables: the business tables the brief's data-paths section
 * names. Everything else in the database is out of this guard's scope, and the
 * brief says so.
 * ──────────────────────────────────────────────────────────────────────────── */

const DECLARED_TABLES = [
  'listings',
  'map_sheet_entries',
  'broker_listings',
  'inquiries',
  'leads',
  'client_requests',
  'client_matches',
  'owner_outreach_log',
  'owner_inbound_events',
  'whatsapp_queue',
  'opt_out',
];

/**
 * Declared tables the roster has no owner for. Recorded, not approved: each is
 * a gap for the roster to close. If one of these gains an owner, this test
 * fails and the line moves out of here.
 */
const UNOWNED_TABLES = ['broker_listings'];

/* ────────────────────────────────────────────────────────────────────────────
 * The declared paths, one entry per row of the brief's data-paths table.
 * ──────────────────────────────────────────────────────────────────────────── */

interface DeclaredPath {
  id: string;
  /** Where the data enters the code. */
  receiver: string;
  /** Declared tables this file writes itself. */
  writes: string[];
  /** Declared table that lands through the canonical ingest bridge. */
  lands?: string;
  /** The writer call that proves the landing, when the brief names one. */
  via?: string;
  /** What reads it back out, for the brief-drift check. */
  readBy: string;
}

const PATHS: DeclaredPath[] = [
  {
    id: 'property-finder',
    receiver: 'apps/sierra-estates-realty/app/(en)/api/properties/sync/route.ts',
    writes: ['listings'],
    lands: 'listings',
    via: "upsertCanonicalListing('property_finder'",
    readBy: 'GET /api/listings',
  },
  {
    id: 'whatsapp-harvest',
    receiver: 'apps/sierra-estates-realty/app/(en)/api/ingest/whatsapp/route.ts',
    writes: ['broker_listings'],
    lands: 'listings',
    via: "upsertCanonicalListing('whatsapp_scrape'",
    readBy: 'GET /api/listings',
  },
  {
    id: 'direct-intake',
    receiver: 'apps/sierra-estates-realty/app/(en)/api/easy-listing/route.ts',
    writes: ['listings', 'map_sheet_entries'],
    via: "insertRecord<{ id: string }>('listings'",
    readBy: 'GET /api/admin/listings',
  },
  {
    id: 'broker-message',
    receiver: 'apps/sierra-estates-realty/lib/services/WhatsAppGroupChatScraper.ts',
    writes: ['listings'],
    readBy: 'GET /api/listings',
  },
  {
    id: 'site-inquiry',
    receiver: 'apps/sierra-estates-realty/app/(en)/api/inquiries/route.ts',
    writes: ['inquiries', 'leads'],
    via: "insertRecord<{ id: string }>('inquiries'",
    readBy: 'GET /api/admin/leads',
  },
  {
    id: 'client-request',
    receiver: 'apps/sierra-estates-realty/lib/services/ClientRequestPipeline.ts',
    writes: ['client_requests'],
    readBy: 'GET /api/admin/client-requests',
  },
  {
    id: 'client-match',
    receiver: 'apps/sierra-estates-realty/lib/services/ClientMatchVerification.ts',
    writes: ['client_matches'],
    readBy: 'GET /api/admin/client-requests',
  },
  {
    id: 'owner-outreach',
    receiver: 'workflows/09-owner-outreach/outreach.js',
    writes: ['owner_outreach_log', 'listings'],
    readBy: 'GET /api/admin/owner-outreach',
  },
  {
    id: 'owner-reply',
    receiver: 'apps/sierra-estates-realty/lib/services/OwnerListingIntakeService.ts',
    writes: ['owner_inbound_events', 'listings'],
    readBy: 'GET /api/admin/owner-intakes',
  },
  {
    id: 'outreach-queue',
    receiver: 'apps/sierra-estates-realty/lib/server/whatsapp-queue.ts',
    writes: ['whatsapp_queue'],
    readBy: 'GET /api/admin/whatsapp/outbox',
  },
  {
    id: 'opt-out',
    receiver: 'apps/sierra-estates-realty/lib/whatsapp/opt-out.ts',
    writes: ['opt_out', 'whatsapp_queue'],
    readBy: 'GET /api/admin/opt-out',
  },
  {
    id: 'photo',
    receiver: 'workflows/03-media-harvester/index.js',
    writes: ['listings'],
    readBy: 'GET /api/listings/[id]',
  },
];

/**
 * Declared receivers that sit outside every path the roster assigns. Each line
 * is a roster gap, not a permission: the intake routes are the least-owned code
 * in the repo, which is exactly where a wrong write would hurt most.
 */
const UNOWNED_RECEIVERS = [
  'apps/sierra-estates-realty/app/(en)/api/properties/sync/route.ts',
  'apps/sierra-estates-realty/app/(en)/api/ingest/whatsapp/route.ts',
  'apps/sierra-estates-realty/app/(en)/api/inquiries/route.ts',
  'workflows/03-media-harvester/index.js',
];

/* ────────────────────────────────────────────────────────────────────────────
 * Scanning
 * ──────────────────────────────────────────────────────────────────────────── */

const WRITE_METHODS = /^\s*\.\s*(insert|update|upsert|delete)/;
// The write-only variants are the same writers with the row-return dropped
// (2027-01-01), so a receiver that uses them is still a declared receiver.
const RECORD_WRITERS = [
  'insertRecord', 'updateRecord', 'upsertRecord', 'deleteRecord',
  'insertRecordMinimal', 'upsertRecordMinimal',
];

/** Every write to a declared table in one file. */
function writesIn(relativePath: string): string[] {
  const source = fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
  const found = new Set<string>();

  for (const table of DECLARED_TABLES) {
    const fromCall = new RegExp(`\\.from\\(\\s*['"]${table}['"]\\s*\\)`, 'g');
    let match: RegExpExecArray | null;
    while ((match = fromCall.exec(source))) {
      const after = source.slice(match.index + match[0].length, match.index + match[0].length + 40);
      if (WRITE_METHODS.test(after)) found.add(table);
    }

    const recordCall = new RegExp(
      `\\b(${RECORD_WRITERS.join('|')})\\s*(?:<[^>]*>)?\\(\\s*['"]${table}['"]`,
      'g',
    );
    while ((match = recordCall.exec(source))) found.add(table);
  }

  return [...found].sort();
}

/** Owner the roster gives a table, or null. */
function ownerOfTable(table: string): string | null {
  const owners = ownership.order.filter((id) => ownership.owners.get(id)?.ownsTables.includes(table));
  if (owners.length > 1) throw new Error(`roster.yml: table "${table}" is claimed by ${owners.join(', ')}`);
  return owners[0] ?? null;
}

/** Owners whose declared paths contain a file. */
function ownersOfPath(relativePath: string): string[] {
  const hits: string[] = [];
  for (const id of ownership.order) {
    for (const owned of ownership.owners.get(id)?.ownsPaths ?? []) {
      const clean = owned.replace(/\/$/, '');
      if (relativePath === clean || relativePath.startsWith(`${clean}/`)) hits.push(id);
    }
  }
  return hits;
}

/* ────────────────────────────────────────────────────────────────────────────
 * A. Inbound
 * ──────────────────────────────────────────────────────────────────────────── */

describe('A. inbound: each declared path lands in the table the brief names', () => {
  for (const declared of PATHS) {
    it(`${declared.id}: ${declared.receiver} writes ${declared.writes.join(', ')}`, () => {
      const absolute = path.join(ROOT, declared.receiver);
      expect(fs.existsSync(absolute), `${declared.receiver} does not exist`).toBe(true);

      const source = fs.readFileSync(absolute, 'utf8');
      if (declared.via) {
        expect(source, `${declared.receiver} no longer calls ${declared.via}`).toContain(declared.via);
      }
      if (declared.id === 'direct-intake') {
        // The unit is staged, not published: the insert carries the moderation gate.
        expect(source).toContain('status: LISTING_STATUS_PENDING_REVIEW');
      }

      // It must land where the brief says, and nowhere else the brief declares.
      expect(writesIn(declared.receiver)).toEqual([...declared.writes].sort());
    });
  }

  it('the brief declares a table that the code actually writes', () => {
    const written = new Set<string>();
    for (const declared of PATHS) {
      for (const table of writesIn(declared.receiver)) written.add(table);
      if (declared.lands) written.add(declared.lands);
    }

    for (const table of DECLARED_TABLES) {
      expect(written.has(table), `no declared receiver writes ${table}`).toBe(true);
    }
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * B. Outbound
 * ──────────────────────────────────────────────────────────────────────────── */

describe('B. outbound: every declared table has one owner, every receiver a home', () => {
  it('each declared table is custodied by exactly one roster owner', () => {
    for (const table of DECLARED_TABLES) {
      const owner = ownerOfTable(table);
      if (UNOWNED_TABLES.includes(table)) {
        expect(owner, `${table} now has an owner (${owner}); move it out of UNOWNED_TABLES`).toBeNull();
      } else {
        expect(owner, `${table} has no owner in .github/agents/roster.yml`).not.toBeNull();
      }
    }
  });

  it('no declared table is owned by two owners at once', () => {
    // ownerOfTable throws on a double claim; call it for every table so a
    // roster edit that shares one shows up here rather than in production.
    for (const table of DECLARED_TABLES) expect(() => ownerOfTable(table)).not.toThrow();
  });

  it('every declared receiver sits in a path the roster assigns, or is a named gap', () => {
    for (const declared of PATHS) {
      const owners = ownersOfPath(declared.receiver);
      if (UNOWNED_RECEIVERS.includes(declared.receiver)) {
        expect(owners, `${declared.receiver} now belongs to ${owners.join(', ')}; move it out of UNOWNED_RECEIVERS`).toEqual([]);
      } else {
        expect(owners.length, `${declared.receiver} belongs to no owner and is not a declared gap`).toBeGreaterThan(0);
      }
    }
  });

  it('the receiver of a table and the owner of that table are the same domain, or the gap is named', () => {
    for (const declared of PATHS) {
      const owners = ownersOfPath(declared.receiver);
      if (owners.length === 0) continue; // covered by UNOWNED_RECEIVERS above
      for (const table of declared.writes) {
        const owner = ownerOfTable(table);
        if (owner === null) continue; // covered by UNOWNED_TABLES above
        // A receiver in another owner's path may still write this table when the
        // brief declares it (the console is the staff write surface). Anything
        // else is a cross-domain write and has to be argued for, not slipped in.
        const declaredCrossDomain =
          declared.id === 'owner-outreach' ||
          declared.id === 'owner-reply' ||
          declared.id === 'opt-out' ||
          declared.id === 'direct-intake' ||
          declared.id === 'broker-message';
        if (!declaredCrossDomain) {
          expect(owners, `${declared.receiver} (${owners.join('+')}) writes ${table}, owned by ${owner}`).toContain(owner);
        }
      }
    }
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * C. Privacy
 * ──────────────────────────────────────────────────────────────────────────── */

describe('C. privacy: the public surface never reads a phone column', () => {
  const PUBLIC_ROOTS = ['apps/sierra-estates-realty/app/(en)/(site)', 'apps/sierra-estates-realty/components/site'];
  const PHONE_COLUMNS = /(owner_phone|broker_phone|ownerPhone|brokerPhone)/;

  function walk(target: string, out: string[] = []): string[] {
    const absolute = path.join(ROOT, target);
    if (!fs.existsSync(absolute)) return out;
    if (fs.statSync(absolute).isFile()) {
      if (/\.(ts|tsx)$/.test(absolute)) out.push(path.relative(ROOT, absolute));
      return out;
    }
    for (const entry of fs.readdirSync(absolute)) walk(path.join(target, entry), out);
    return out;
  }

  it('no page or site component mentions an owner or broker phone column', () => {
    const scanned: string[] = [];
    for (const root of PUBLIC_ROOTS) {
      // The walk returns nothing when a root is gone, and an empty scan used to
      // read as a clean scan (2026-12-24). These roots are hardcoded, so a
      // rename has to fail here rather than quietly retire the privacy check.
      expect(fs.existsSync(path.join(ROOT, root)), `public surface root is missing: ${root}`).toBe(true);
      scanned.push(...walk(root));
    }
    expect(scanned.length, 'the privacy walk found no public-surface files, so it checked nothing').toBeGreaterThan(0);
    const offenders = scanned.filter((file) =>
      PHONE_COLUMNS.test(fs.readFileSync(path.join(ROOT, file), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * D. Behaviour: the direct-intake mappers, executed
 * ──────────────────────────────────────────────────────────────────────────── */

describe('D. behaviour: a representative message routes where the brief says', () => {
  const ownerMessage = {
    role: 'OWNER',
    name: 'Ahmed Fawzy',
    phone: '011 3389 2192',
    details: 'شقة للبيع في ماونتن فيو 3 غرف 120 متر بسعر 4500000',
  };

  it('normalises an Egyptian mobile the same way on both intake paths', () => {
    // Both copies return the same E.164 string for the same input. The format
    // matters: `leads.phone` and `listings.owner_phone` are matched against each
    // other, so a local-format number on one path would miss the other.
    const fromForms = normalizeEgyptianPhone('011 3389 2192');
    const fromIntake = parseEasyListing(ownerMessage).uploader_phone;

    expect(fromForms).toBe('+201133892192');
    expect(fromIntake).toBe(fromForms);
    expect(normalizeEgyptianPhone('+20 113 389 2192')).toBe(fromForms);
    expect(normalizeEgyptianPhone('not a phone')).toBeNull();
  });

  it('an owner message routes to the inventory, staged for review, never published', () => {
    const parsed = parseEasyListing(ownerMessage);
    const payload = toPayload(parsed);

    expect(payload.routing_destination).toBe('MAIN_INVENTORY');
    expect(payload.uploader_phone).toBe('+201133892192');
    expect(payload.automation_flags.auto_publish_ads).toBe(true);
    expect(payload.automation_flags.trigger_photo_request_bot).toBe(false);
    // The row is created as Pending Review by the route; the payload carries the
    // routing decision, and the route is asserted to write that status in A.
  });

  it('a broker message routes to the map sheet and asks for photos', () => {
    const parsed = parseEasyListing({ ...ownerMessage, role: 'BROKER' });
    const payload = toPayload(parsed);

    expect(payload.routing_destination).toBe('MAP_SHEET');
    expect(payload.automation_flags.trigger_photo_request_bot).toBe(true);
  });

  it('refuses to invent a phone number when the text has none', () => {
    expect(() =>
      parseEasyListing({ role: 'OWNER', name: 'Ahmed Fawzy', phone: '', details: 'شقة للبيع 3 غرف' }),
    ).toThrow(EasyListingValidationError);
  });

  it('refuses an unknown uploader role', () => {
    expect(() => parseEasyListing({ ...ownerMessage, role: 'STRANGER' })).toThrow(EasyListingValidationError);
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * E. The brief and the code do not drift apart
 * ──────────────────────────────────────────────────────────────────────────── */

describe('E. the brief names what this test checks', () => {
  const brief = fs.readFileSync(README, 'utf8');

  it('README.md has a data-paths section', () => {
    expect(brief).toMatch(/^## .*Data paths/m);
  });

  it('every declared table appears in the brief', () => {
    for (const table of DECLARED_TABLES) {
      expect(brief.includes(table), `${table} is not named in README.md`).toBe(true);
    }
  });

  it('every declared receiver appears in the brief', () => {
    for (const declared of PATHS) {
      expect(brief.includes(declared.receiver), `${declared.receiver} is not named in README.md`).toBe(true);
    }
  });
});
