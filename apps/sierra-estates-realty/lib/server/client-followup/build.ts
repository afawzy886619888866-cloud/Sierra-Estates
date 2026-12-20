import 'server-only';

/**
 * CLIENT FOLLOW-UP — the database half.
 *
 * Reads the clients (leads + the /request form), the published units, the
 * opt-out list and the last seven days of contact; hands them to the pure
 * planner in ./plan; writes the day's run, the planned messages and the log.
 *
 * WHAT THIS FILE WILL NOT DO
 *   - it never sends. A plan row is 'proposed' until a person approves it, and
 *     only an approved row can be served to the sender;
 *   - it never invents a unit, a price or a phone number: a client with no
 *     published match gets the "tell me what you need" message, and a unit with
 *     no real price is not offered at all;
 *   - it never widens a read to make the batch look bigger. Every skip is
 *     counted and named.
 *
 * If migration 20261220_077 has not been applied, every entry point here fails
 * closed with MigrationMissingError, which the routes turn into a 503 that says
 * so. A missing table is never "no clients today".
 */

import { insertRecord, listRecords, updateRecord } from '@sierra-estates/db';
import {
  FOLLOWUP_RULES,
  clientFromLead,
  clientFromRequest,
  dayKey,
  hourInCairo,
  planBatch,
  summaryArabic,
  unitFromListing,
  weekKey,
  type BatchResult,
  type ClientRequirement,
  type Language,
  type PlannedMessage,
  type PublishedUnit,
} from './plan';

export const TABLES = {
  runs: 'client_followup_runs',
  plans: 'client_followup_plans',
  events: 'client_followup_events',
} as const;

export class MigrationMissingError extends Error {
  constructor(table: string, cause: string) {
    super(
      `client follow-up: table ${table} is missing (${cause}). Apply supabase/migrations/20261220_077_client_followup_hermes.sql first; nothing was planned or sent.`,
    );
    this.name = 'MigrationMissingError';
  }
}

type Row = Record<string, unknown>;

/** Reads tolerate both key spellings the db layer may hand back. */
function field(row: Row, ...names: string[]): unknown {
  for (const name of names) {
    if (row[name] !== undefined && row[name] !== null) return row[name];
  }
  return null;
}

function text(row: Row, ...names: string[]): string {
  const value = field(row, ...names);
  return value === null ? '' : String(value);
}

function isMissingTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /42P01|does not exist|Could not find the table|schema cache/i.test(message);
}

interface ReadOptions {
  where?: Array<{ column: string; op?: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'in' | 'notIn' | 'notLike'; value: unknown }>;
  orderBy?: { column: string; ascending?: boolean };
  limit?: number;
  select?: string;
}

async function readTable<T extends Row>(table: string, options: ReadOptions): Promise<T[]> {
  try {
    return (await listRecords<T>(table, options)) as T[];
  } catch (error) {
    if (isMissingTable(error)) {
      throw new MigrationMissingError(table, error instanceof Error ? error.message : String(error));
    }
    throw error;
  }
}

async function writeRow(table: string, row: Row): Promise<Row> {
  try {
    return (await insertRecord<Row>(table, row)) as Row;
  } catch (error) {
    if (isMissingTable(error)) {
      throw new MigrationMissingError(table, error instanceof Error ? error.message : String(error));
    }
    throw error;
  }
}

// ─── inputs ────────────────────────────────────────────────────────────────

const LEAD_COLUMNS =
  'id,full_name,phone,channel,lead_type,target_compound,target_property_type,budget_min,budget_max,preferred_bedrooms,mode,source,status,summary_notes,created_at';
const REQUEST_COLUMNS =
  'id,request_code,client_name,phone_normalized,transaction_type,property_type,compound_zone,budget_egp,area_sqm,bedrooms,source,notes,whatsapp_optin,status,created_at';
const UNIT_COLUMNS =
  'code,compound,property_type,deal_type,area_sqm,bedrooms,price,photo_count,img,status,publish_status';

export interface LoadedInputs {
  clients: ClientRequirement[];
  units: PublishedUnit[];
  contactedThisWeek: string[];
  optedOut: string[];
  sentToday: number;
  considered: { leads: number; requests: number; units: number };
}

export async function loadInputs(now: Date): Promise<LoadedInputs> {
  const since = new Date(now.getTime() - FOLLOWUP_RULES.lookbackDays * 86_400_000).toISOString();

  const [leads, requests, unitRows, optOutRows, weekPlans, queueRows, todaySent] = await Promise.all([
    readTable<Row>('leads', {
      where: [{ column: 'createdAt', op: 'gte', value: since }],
      select: LEAD_COLUMNS,
      orderBy: { column: 'createdAt', ascending: false },
      limit: 500,
    }),
    readTable<Row>('client_requests', {
      where: [{ column: 'createdAt', op: 'gte', value: since }],
      select: REQUEST_COLUMNS,
      orderBy: { column: 'createdAt', ascending: false },
      limit: 500,
    }),
    readTable<Row>('listings', {
      where: [
        { column: 'status', value: 'active' },
        { column: 'publishStatus', value: 'PUBLISHABLE' },
      ],
      select: UNIT_COLUMNS,
      orderBy: { column: 'updatedAt', ascending: false },
      limit: 1000,
    }),
    readTable<Row>('opt_out', { select: 'phone_normalized', limit: 5000 }),
    readTable<Row>(TABLES.plans, {
      where: [{ column: 'weekKey', value: weekKey(now) }],
      select: 'phone_normalized',
      limit: 5000,
    }),
    readTable<Row>('whatsapp_queue', {
      where: [
        { column: 'purpose', value: 'client-followup' },
        { column: 'sentAt', op: 'gte', value: new Date(now.getTime() - 7 * 86_400_000).toISOString() },
      ],
      select: 'recipient_phone',
      limit: 5000,
    }),
    readTable<Row>(TABLES.plans, {
      where: [
        { column: 'status', value: 'sent' },
        { column: 'sentAt', op: 'gte', value: startOfCairoDay(now) },
      ],
      select: 'id',
      limit: 5000,
    }),
  ]);

  // One client per phone number. The /request row wins: it carries the
  // structured requirement and the consent the visitor actually ticked.
  const byPhone = new Map<string, ClientRequirement>();

  for (const row of requests) {
    const client = clientFromRequest(row);
    if (client) byPhone.set(client.phone, client);
  }

  for (const row of leads) {
    const client = clientFromLead(row);
    if (client && !byPhone.has(client.phone)) byPhone.set(client.phone, client);
  }

  const units: PublishedUnit[] = unitRows.map(unitFromListing);

  const contactedThisWeek = [
    ...weekPlans.map((row) => String(field(row, 'phoneNormalized', 'phone_normalized') ?? '')),
    ...queueRows.map((row) => String(field(row, 'recipientPhone', 'recipient_phone') ?? '')),
  ].filter(Boolean);

  const optedOut = optOutRows
    .map((row) => String(field(row, 'phoneNormalized', 'phone_normalized') ?? ''))
    .filter(Boolean);

  return {
    clients: [...byPhone.values()],
    units,
    contactedThisWeek,
    optedOut,
    sentToday: todaySent.length,
    considered: { leads: leads.length, requests: requests.length, units: units.length },
  };
}

/** Midnight today in Cairo, as an ISO instant. */
export function startOfCairoDay(now: Date): string {
  const hour = hourInCairo(now);
  const minute = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: FOLLOWUP_RULES.timezone, minute: '2-digit' }).format(now),
  );
  const back = hour * 60 + minute;
  return new Date(now.getTime() - back * 60_000).toISOString();
}

/**
 * The next moment inside the send window (11:00–20:00 Cairo). Outside it the
 * batch is still planned, it is simply scheduled for when a message may go.
 */
export function nextSendWindowStart(now: Date): Date {
  const hour = hourInCairo(now);
  const { windowStartHour, windowEndHour } = FOLLOWUP_RULES;
  if (hour >= windowStartHour && hour < windowEndHour) return now;
  const hoursForward = hour < windowStartHour ? windowStartHour - hour : 24 - hour + windowStartHour;
  return new Date(now.getTime() + hoursForward * 3_600_000);
}

// ─── the run ───────────────────────────────────────────────────────────────

export interface BuildResult {
  runId: string;
  counts: Record<string, number>;
  batch: PlannedMessage[];
  skipped: BatchResult['skipped'];
  summaryAr: string;
  considered: LoadedInputs['considered'];
}

export async function buildDailyPlan(options: { now?: Date; random?: () => number } = {}): Promise<BuildResult> {
  const now = options.now ?? new Date();
  const started = await writeRow(TABLES.runs, {
    agent: FOLLOWUP_RULES.agent,
    mode: 'plan',
    status: 'running',
    startedAt: now.toISOString(),
  });
  const runId = text(started, 'id');

  try {
    const inputs = await loadInputs(now);
    const result = planBatch({
      clients: inputs.clients,
      units: inputs.units,
      contactedThisWeek: inputs.contactedThisWeek,
      optedOut: inputs.optedOut,
      sentToday: inputs.sentToday,
      now: nextSendWindowStart(now),
      random: options.random,
    });

    let stored = 0;
    for (const message of result.batch) {
      try {
        const row = await writeRow(TABLES.plans, {
          runId,
          clientRef: message.clientRef,
          clientName: message.clientName,
          phoneNormalized: message.phone,
          language: message.language,
          weekKey: message.weekKey,
          unitCode: message.unitCode,
          unitUrl: message.unitUrl,
          unitPhoto: message.unitPhoto,
          unitPriceEgp: message.unitPriceEgp,
          unitPriceText: message.unitPriceText,
          matchScore: message.matchScore,
          matchReasons: message.matchReasons,
          templateKey: message.templateKey,
          body: message.body,
          bodyFingerprint: message.bodyFingerprint,
          status: 'proposed',
          scheduledFor: message.scheduledFor,
        });
        stored += 1;
        await writeRow(TABLES.events, {
          planId: text(row, 'id'),
          clientRef: message.clientRef,
          phoneNormalized: message.phone,
          kind: 'planned',
          actor: 'cron',
          eventKey: `planned:${message.phone}:${message.weekKey}`,
          payload: {
            unitCode: message.unitCode,
            matchScore: message.matchScore,
            matchReasons: message.matchReasons,
            scheduledFor: message.scheduledFor,
          },
        });
      } catch (error) {
        // The unique index is the real "once a week" rule; a duplicate here
        // means another run already planned this client, which is a skip, not
        // a failure.
        const message_ = error instanceof Error ? error.message : String(error);
        if (/duplicate key|23505|unique/i.test(message_)) {
          result.counts.skipped_already_this_week = (result.counts.skipped_already_this_week ?? 0) + 1;
          result.skipped.push({ ref: message.clientRef, phone: message.phone, reason: 'skipped_already_this_week' });
          continue;
        }
        throw error;
      }
    }

    result.counts.planned = stored;
    const summaryAr = summaryArabic(result.counts);
    await updateRecord(TABLES.runs, runId, {
      status: 'ok',
      finishedAt: new Date().toISOString(),
      counts: { ...result.counts, considered: inputs.clients.length, leads: inputs.considered.leads, requests: inputs.considered.requests, units: inputs.considered.units },
      summaryAr,
    });

    return {
      runId,
      counts: result.counts,
      batch: result.batch.slice(0, stored),
      skipped: result.skipped,
      summaryAr,
      considered: inputs.considered,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await updateRecord(TABLES.runs, runId, {
      status: 'failed',
      finishedAt: new Date().toISOString(),
      refusalReason: reason,
      summaryAr: 'الخطة ما اتعملتش. السبب مكتوب في السجل.',
    }).catch(() => undefined);
    throw error;
  }
}

// ─── reading back, for the sender and the admin ────────────────────────────

export interface ServedPlan {
  planId: string;
  clientRef: string;
  clientName: string;
  phone: string;
  language: Language;
  unitCode: string | null;
  unitUrl: string | null;
  unitPhoto: string | null;
  unitPriceText: string;
  body: string;
  fingerprint: string;
  scheduledFor: string | null;
  status: string;
}

function toServed(row: Row): ServedPlan {
  return {
    planId: text(row, 'id'),
    clientRef: text(row, 'clientRef', 'client_ref'),
    clientName: text(row, 'clientName', 'client_name'),
    phone: text(row, 'phoneNormalized', 'phone_normalized'),
    language: (text(row, 'language') === 'ar' ? 'ar' : 'en') as Language,
    unitCode: text(row, 'unitCode', 'unit_code') || null,
    unitUrl: text(row, 'unitUrl', 'unit_url') || null,
    unitPhoto: text(row, 'unitPhoto', 'unit_photo') || null,
    unitPriceText: text(row, 'unitPriceText', 'unit_price_text'),
    body: text(row, 'body'),
    fingerprint: text(row, 'bodyFingerprint', 'body_fingerprint'),
    scheduledFor: text(row, 'scheduledFor', 'scheduled_for') || null,
    status: text(row, 'status'),
  };
}

/** Approved, unsent plans, in scheduled order — the only things a sender may send. */
export async function readSendable(limit: number = FOLLOWUP_RULES.batchSize): Promise<ServedPlan[]> {
  const rows = await readTable<Row>(TABLES.plans, {
    where: [{ column: 'status', value: 'approved' }],
    orderBy: { column: 'scheduledFor', ascending: true },
    limit: Math.min(Math.max(limit, 1), 50),
  });
  return rows.filter((row) => !field(row, 'sentAt', 'sent_at')).map(toServed);
}

/** Everything planned for a Cairo day, whatever its status. */
export async function readDay(day: string = dayKey(new Date())): Promise<ServedPlan[]> {
  const start = `${day}T00:00:00+02:00`;
  const rows = await readTable<Row>(TABLES.plans, {
    where: [{ column: 'createdAt', op: 'gte', value: start }],
    orderBy: { column: 'createdAt', ascending: false },
    limit: 500,
  });
  return rows.map(toServed);
}

export async function findPlan(planId: string): Promise<Row | null> {
  const rows = await readTable<Row>(TABLES.plans, {
    where: [{ column: 'id', value: planId }],
    limit: 1,
  });
  return rows[0] ?? null;
}
