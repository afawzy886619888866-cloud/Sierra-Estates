/* cspell:words ilike Postgrest */
import type { SupabaseClient } from '@supabase/supabase-js';
import { assertCanonicalBackendForWrites } from './backend-policy';
import { getSupabaseAdmin } from './supabase';
import { priceProblem, PriceSanityError } from './price-sanity';
import { phoneProblem, PhoneSanityError, PHONE_TABLES } from './phone-sanity';

/**
 * Table-agnostic record access for the Firebase → Supabase migration.
 *
 * Two things this layer exists to absorb, so that migrating a route is a small
 * diff rather than a rewrite:
 *
 * 1. **Naming.** Routes, their Zod schemas and the frontend all speak
 *    camelCase; Postgres columns are snake_case. Converting at this boundary
 *    keeps every API response byte-identical to the Firestore era, so no
 *    client change is needed.
 * 2. **Errors.** supabase-js returns `{ data, error }` rather than throwing.
 *    Routes previously relied on Firestore throwing into their try/catch, so
 *    silently ignoring `error` would turn a failed write into a 200. These
 *    helpers throw, preserving the existing control flow.
 *
 * Callers are server-side routes that have already authorised the request
 * (verifyAdminRequest and friends), so they use the service-role client. RLS
 * remains the protection for anything talking to Supabase directly.
 */

export type RecordData = Record<string, unknown>;

const CAMEL_BOUNDARY = /[A-Z]/g;
const SNAKE_BOUNDARY = /_([a-z0-9])/g;

export function snakeCaseKey(key: string): string {
    return key.replace(CAMEL_BOUNDARY, (c) => `_${c.toLowerCase()}`);
}

export function camelCaseKey(key: string): string {
    return key.replace(SNAKE_BOUNDARY, (_, c: string) => c.toUpperCase());
}

/** Deep key conversion. Arrays are mapped; Date becomes an ISO string. */
function convertKeys<T>(value: unknown, convert: (key: string) => string): T {
    if (Array.isArray(value)) {
        return value.map((item) => convertKeys(item, convert)) as unknown as T;
    }
    if (value instanceof Date) {
        return value.toISOString() as unknown as T;
    }
    // Plain objects only: leave class instances and null alone.
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        const entries: [string, unknown][] = [];
        for (const [key, item] of Object.entries(value as RecordData)) {
            const safeKey = convert(key);
            if (safeKey !== '__proto__' && safeKey !== 'constructor' && safeKey !== 'prototype') {
                entries.push([safeKey, convertKeys(item, convert)]);
            }
        }
        return Object.fromEntries(entries) as unknown as T;
    }
    return value as T;
}

export function toColumns<T = RecordData>(value: unknown): T {
    return convertKeys<T>(value, snakeCaseKey);
}

export function toRecord<T = RecordData>(value: unknown): T {
    return convertKeys<T>(value, camelCaseKey);
}

export interface WhereClause {
    column: string;
    /**
     * Defaults to equality, matching the Firestore `where(x, '==', y)` usage.
     *
     * `is` is how a NULL is compared. `eq` with a null value becomes PostgREST's
     * `column=eq.null`, which is not a null test: for a timestamptz column the
     * server tries to cast the text "null" and answers 22P02, so the whole read
     * throws. That is what kept `failed_orchestrations` empty while jobs failed
     * (see lib/server/automation-run.ts) — the DLQ write never got past its own
     * "is this already open" read.
     */
    op?: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'in' | 'notIn' | 'notLike' | 'is';
    value: unknown;
}

export interface ListOptions {
    where?: WhereClause[];
    orderBy?: { column: string; ascending?: boolean };
    limit?: number;
    offset?: number;
    /** Column list; defaults to everything. */
    select?: string;
}

function client(): SupabaseClient {
    return getSupabaseAdmin();
}

function writeClient(): SupabaseClient {
    assertCanonicalBackendForWrites('supabase-record-write');
    return getSupabaseAdmin();
}

/** Throw on a supabase-js error so callers' existing try/catch still fires. */
function raise(context: string, error: { message: string } | null): void {
    if (error) {
        throw new Error(`[supabase:${context}] ${error.message}`);
    }
}

/**
 * Apply one filter. Written as a switch rather than `query[op](...)` because
 * the builder's methods have distinct signatures, so an indexed call is not
 * type-safe and TypeScript rejects it.
 */
function applyWhere<Q extends PostgrestFilter<Q>>(query: Q, clause: WhereClause): Q {
    const column = snakeCaseKey(clause.column);
    const value = clause.value;
    switch (clause.op ?? 'eq') {
        case 'neq':
            return query.neq(column, value);
        case 'gt':
            return query.gt(column, value);
        case 'gte':
            return query.gte(column, value);
        case 'lt':
            return query.lt(column, value);
        case 'lte':
            return query.lte(column, value);
        case 'like':
            return query.like(column, String(value));
        case 'ilike':
            return query.ilike(column, String(value));
        case 'in':
            return query.in(column, value as readonly unknown[]);
        case 'notIn':
            // PostgREST has no "not in" column operator; it is not(column, 'in', ...).
            return query.not(column, 'in', value as readonly unknown[]);
        case 'notLike':
            return query.not(column, 'like', String(value));
        case 'is':
            // PostgREST's null/boolean test: `.is(column, null)` → `column=is.null`.
            return query.is(column, value as boolean | null);
        case 'eq':
        default:
            return query.eq(column, value);
    }
}

/** The subset of the PostgREST builder applyWhere needs. */
interface PostgrestFilter<Q> {
    eq(column: string, value: unknown): Q;
    neq(column: string, value: unknown): Q;
    gt(column: string, value: unknown): Q;
    gte(column: string, value: unknown): Q;
    lt(column: string, value: unknown): Q;
    lte(column: string, value: unknown): Q;
    like(column: string, value: string): Q;
    ilike(column: string, value: string): Q;
    in(column: string, values: readonly unknown[]): Q;
    not(column: string, operator: string, value: unknown): Q;
    is(column: string, value: boolean | null): Q;
}

/** Refuse a contact write whose phone cannot be a phone (RULES.md R35). */
function assertPhoneSane(table: string, values: RecordData): void {
    if (!PHONE_TABLES.has(table)) return;
    const problem = phoneProblem(values, { table });
    if (problem) throw new PhoneSanityError(problem);
}

/** One refused contact row, with what was wrong and which row it was (RULES.md R35). */
export type PhoneRejection = { code: string; message: string; row: RecordData };

/**
 * Split a batch into the rows whose phone may be written and the rows whose may
 * not.
 *
 * Same shape as `partitionPriceSane`, for the same reason: 2026-12-22 a
 * broker-sheet sentence was written to a phone column on 7,042 lead rows, and a
 * batch import is exactly how that reaches that many rows. A sentence in a phone
 * column is bad DATA, not a programming error, so the row is refused, counted
 * and named, and the rest of the batch is written. The single-row helpers keep
 * the throw, where a bad value at that point is the caller's mistake.
 */
function partitionPhoneSane(table: string, rows: RecordData[]): { ok: RecordData[]; rejected: PhoneRejection[] } {
    if (!PHONE_TABLES.has(table)) return { ok: rows, rejected: [] };
    const ok: RecordData[] = [];
    const rejected: PhoneRejection[] = [];
    for (const row of rows) {
        const problem = phoneProblem(row, { table });
        if (problem) rejected.push({ ...problem, row });
        else ok.push(row);
    }
    if (rejected.length) {
        console.warn(
            `[phone-sanity] ${table}: refused ${rejected.length} of ${rows.length} row(s) — ` +
                rejected.map((r) => r.code).join(', '),
        );
    }
    return { ok, rejected };
}

/** Refuse a listings write whose price contradicts its own mode (RULES.md R32). */
function assertPriceSane(table: string, values: RecordData): void {
    if (table !== 'listings') return;
    const problem = priceProblem(values);
    if (problem) throw new PriceSanityError(problem);
}

/** One refused row, with what was wrong and which row it was. */
export type PriceRejection = { code: string; message: string; row: RecordData };

/**
 * Split a batch into the rows that may be written and the rows that may not.
 *
 * 2026-12-22: a single sale row carrying a rent-band price threw out of a batch
 * and killed the whole sync — one bad row in a data set of 2,434 turned a data
 * defect into an outage. A price that contradicts its own row is bad DATA, not a
 * programming error, so the row is refused, counted and named, and the rest of
 * the batch is written. `assertPriceSane` keeps the throw for the single-row
 * helpers, where a contradiction at that point is the caller's mistake.
 */
function partitionPriceSane(table: string, rows: RecordData[]): { ok: RecordData[]; rejected: PriceRejection[] } {
    if (table !== 'listings') return { ok: rows, rejected: [] };
    const ok: RecordData[] = [];
    const rejected: PriceRejection[] = [];
    for (const row of rows) {
        const problem = priceProblem(row);
        if (problem) rejected.push({ ...problem, row });
        else ok.push(row);
    }
    if (rejected.length) {
        console.warn(
            `[price-sanity] ${table}: refused ${rejected.length} of ${rows.length} row(s) — ` +
                rejected.map((r) => r.code).join(', '),
        );
    }
    return { ok, rejected };
}

export async function listRecords<T = RecordData>(
    table: string,
    options: ListOptions = {}
): Promise<T[]> {
    const selectClause = options.select
        ? options.select.split(',').map((s) => snakeCaseKey(s.trim())).join(',')
        : '*';
    let query = client().from(table).select(selectClause);

    for (const clause of options.where ?? []) {
        query = applyWhere(query, clause);
    }

    if (options.orderBy) {
        query = query.order(snakeCaseKey(options.orderBy.column), {
            ascending: options.orderBy.ascending ?? true,
        });
    }
    if (options.limit != null) {
        const from = options.offset ?? 0;
        query = query.range(from, from + options.limit - 1);
    }

    const { data, error } = await query;
    raise(`list ${table}`, error);
    return toRecord<T[]>(data ?? []);
}

/** The default page size for a paged read.
 *
 * PostgREST answers at most `db-max-rows` rows per request (1000 on Supabase),
 * whatever `limit` or `Range` the caller asks for. A single `listRecords` call
 * therefore never sees past the first page, which is why counting rows from one
 * is wrong on any table bigger than that ceiling.
 */
export const POSTGREST_PAGE_SIZE = 1000;

export interface ListAllOptions extends ListOptions {
    /** Rows per request. Never above POSTGREST_PAGE_SIZE - asking for more is
     *  silently truncated by the server, not honoured. */
    pageSize?: number;
    /** Safety stop so a runaway table cannot page forever. Exceeding it throws
     *  instead of returning a partial table dressed up as the whole thing. */
    maxRows?: number;
}

/**
 * Every row matching `options`, across as many requests as it takes.
 *
 * Use this - not `listRecords` - whenever the caller counts, sums or buckets the
 * result: a total computed from one page is the page's size, not the table's.
 * `countRecords` remains the right call when only the number is needed.
 *
 * The loop stops on an EMPTY page rather than a short one, so it stays correct
 * even when the server's ceiling is lower than the requested page size.
 */
export async function listAllRecords<T = RecordData>(
    table: string,
    options: ListAllOptions = {}
): Promise<T[]> {
    const { pageSize: requested = POSTGREST_PAGE_SIZE, maxRows = 100_000, ...list } = options;
    const pageSize = Math.min(Math.max(requested, 1), POSTGREST_PAGE_SIZE);
    const out: T[] = [];
    let offset = 0;
    for (;;) {
        if (offset >= maxRows) {
            throw new Error(
                `[supabase:list-all ${table}] still returning rows past ${maxRows} - refusing to hand back a partial table as a total`
            );
        }
        const page = await listRecords<T>(table, { ...list, limit: pageSize, offset });
        if (page.length === 0) return out;
        out.push(...page);
        // Advance by what came back, not by what was asked for: when the server
        // ceiling is below the page size, a fixed stride would skip the rows in
        // between and report the remainder as the whole table.
        offset += page.length;
    }
}

export async function getRecord<T = RecordData>(
    table: string,
    id: string,
    idColumn = 'id'
): Promise<T | null> {
    const { data, error } = await client()
        .from(table)
        .select('*')
        .eq(idColumn, id)
        .maybeSingle();

    raise(`get ${table}`, error);
    return data ? toRecord<T>(data) : null;
}

export async function insertRecord<T = RecordData>(
    table: string,
    values: RecordData
): Promise<T> {
    assertPriceSane(table, values);
    assertPhoneSane(table, values);
    const { data, error } = await writeClient()
        .from(table)
        .insert(toColumns(values))
        .select()
        .single();

    raise(`insert ${table}`, error);
    return toRecord<T>(data);
}

export async function updateRecord<T = RecordData>(
    table: string,
    id: string,
    values: RecordData,
    idColumn = 'id'
): Promise<T | null> {
    assertPriceSane(table, values);
    assertPhoneSane(table, values);
    const { data, error } = await writeClient()
        .from(table)
        .update(toColumns(values))
        .eq(idColumn, id)
        .select()
        .maybeSingle();

    raise(`update ${table}`, error);
    return data ? toRecord<T>(data) : null;
}

/**
 * Update every row matching `where` in ONE statement.
 *
 * Why this exists (2026-12-18): /api/cron/lead-timers used to flip
 * pending → overdue one row per round trip (`updateRecord` in a loop). With a
 * real backlog that loop ran to hundreds of sequential PostgREST calls, blew
 * the dispatcher's 45 s deadline, and every run died with a 500 while nothing
 * was flipped. The same decision expressed as one statement costs one round
 * trip regardless of backlog size.
 *
 * An empty `where` is refused: a filterless bulk update would rewrite the
 * whole table, which is never what a caller means.
 */
export async function updateRecordsWhere(
    table: string,
    where: WhereClause[],
    values: RecordData
): Promise<number> {
    if (!where.length) {
        throw new Error(`[supabase:update ${table}] refusing a bulk update with no filter`);
    }
    assertPriceSane(table, values);
    assertPhoneSane(table, values);
    let query = writeClient().from(table).update(toColumns(values));
    for (const clause of where) {
        query = applyWhere(query, clause);
    }
    const { data, error } = await query.select('id');
    raise(`update ${table} (bulk)`, error);
    return (data ?? []).length;
}

/** Insert or update on conflict — the Firestore `set(..., { merge: true })` shape. */
export async function upsertRecord<T = RecordData>(
    table: string,
    values: RecordData,
    onConflict = 'id'
): Promise<T> {
    assertPriceSane(table, values);
    assertPhoneSane(table, values);
    const { data, error } = await writeClient()
        .from(table)
        .upsert(toColumns(values), { onConflict })
        .select()
        .single();

    raise(`upsert ${table}`, error);
    return toRecord<T>(data);
}

/** Insert without asking for the row back.
 *
 * WHY (2027-01-01). insertRecord() ends in .select().single(), so every insert
 * ships the whole row back over the wire. On webhook_logs that is 2,712 bytes
 * average per insert at ~171 inserts an hour, and broker_listings 1,126 bytes
 * at ~159 an hour: about 15 MB a day of egress for a caller that only ever
 * wanted the primary key. Dropping .select() makes PostgREST answer
 * `Prefer: return=minimal` - no body at all.
 *
 * The id is the caller's: both tables key on TEXT with a uuid default, so a
 * caller that needs the key mints one (crypto.randomUUID()) and passes it in.
 */
export async function insertRecordMinimal(
    table: string,
    values: RecordData
): Promise<void> {
    assertPriceSane(table, values);
    assertPhoneSane(table, values);
    const { error } = await writeClient().from(table).insert(toColumns(values));
    raise(`insert ${table}`, error);
}

/** Upsert without asking for the row back - the write-only twin of upsertRecord.
 *
 * WHY (2027-01-01). The WhatsApp heartbeat did getRecord() (select '*', the
 * whole config JSONB) then upsertRecord(), which returned the row again. Four
 * writers pulse every 60 s for a row nothing reads faster than ten minutes
 * (FLEET_ACTIVE_WINDOW_MS). One write, no read, no returned row.
 */
export async function upsertRecordMinimal(
    table: string,
    values: RecordData,
    onConflict = 'id'
): Promise<void> {
    assertPriceSane(table, values);
    assertPhoneSane(table, values);
    const { error } = await writeClient()
        .from(table)
        .upsert(toColumns(values), { onConflict });
    raise(`upsert ${table}`, error);
}

/** Insert many rows in one round trip, chunked to keep the request body sane. */
export async function insertRecords<T = RecordData>(
    table: string,
    rows: RecordData[],
    chunkSize = 500
): Promise<T[]> {
    const out: T[] = [];
    const priceOk = partitionPriceSane(table, rows);
    const { ok } = partitionPhoneSane(table, priceOk.ok);
    for (let i = 0; i < ok.length; i += chunkSize) {
        const chunk = ok.slice(i, i + chunkSize).map((row) => toColumns(row));
        const { data, error } = await writeClient().from(table).insert(chunk).select();

        raise(`insert ${table} [${i}..${i + chunk.length})`, error);
        for (const row of data ?? []) out.push(toRecord<T>(row));
    }
    return out;
}

/**
 * Upsert many rows in one round trip.
 *
 * Firestore callers chunked these into batches because a WriteBatch caps at 500
 * operations. Postgres has no such cap, but a very large payload still has to
 * fit in one request body, so the rows are sent in chunks — larger than the
 * Firestore limit, and each chunk is a single atomic statement.
 */
export async function upsertRecords<T = RecordData>(
    table: string,
    rows: RecordData[],
    onConflict = 'id',
    chunkSize = 500
): Promise<T[]> {
    const priceOk = partitionPriceSane(table, rows);
    const { ok } = partitionPhoneSane(table, priceOk.ok);
    const out: T[] = [];
    for (let i = 0; i < ok.length; i += chunkSize) {
        const chunk = ok.slice(i, i + chunkSize).map((row) => toColumns(row));
        const { data, error } = await writeClient()
            .from(table)
            .upsert(chunk, { onConflict })
            .select();

        raise(`upsert ${table} [${i}..${i + chunk.length})`, error);
        for (const row of data ?? []) out.push(toRecord<T>(row));
    }
    return out;
}

export async function deleteRecord(
    table: string,
    id: string,
    idColumn = 'id'
): Promise<void> {
    const { error } = await writeClient().from(table).delete().eq(idColumn, id);
    raise(`delete ${table}`, error);
}

export async function countRecords(
    table: string,
    where: WhereClause[] = []
): Promise<number> {
    let query = client().from(table).select('*', { count: 'exact', head: true });
    for (const clause of where) {
        query = applyWhere(query, clause);
    }
    const { count, error } = await query;
    raise(`count ${table}`, error);
    return count ?? 0;
}
