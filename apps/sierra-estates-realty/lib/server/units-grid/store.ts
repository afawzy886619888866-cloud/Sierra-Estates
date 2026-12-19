import 'server-only';

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import { GRID_SELECT, pricePerSqm, type GridFieldKey } from '@/lib/units-grid/fields';
import { judgePriceGate } from '@/lib/units-grid/gate';
import type { ChangeActor } from './actor';

/**
 * THE WORKING GRID'S DATA LAYER.
 *
 * Two stores behind one interface:
 *
 *   database — the real one. Reads public.listings, writes through the
 *              apply_listing_edit() RPC so the change log is attributed, and
 *              reads public.listing_change_log for the feed. The publish gate
 *              is the database trigger's, not ours.
 *
 *   local_preview — a file-backed store used ONLY to render the grid on a
 *              machine with no database credentials (the build/CI box, a
 *              designer's laptop). It applies the same whitelist and the same
 *              price-gate rule, and every response says `store: 'local_preview'`
 *              so the page can label itself. It is selected only when
 *              UNITS_GRID_LOCAL_STORE=1 and NODE_ENV !== 'production' — it can
 *              never be reached by the deployed admin.
 *
 * The honest line: the preview proves the screen and the flow with real unit
 * data. It does not prove the trigger or the RPC; that needs the database.
 */

export type StoreKind = 'database' | 'local_preview';

export interface GridUnit {
  id: string;
  code: string | null;
  compound: string | null;
  location_area: string | null;
  property_type: string | null;
  deal_type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  area_sqm: number | null;
  price: number | null;
  price_currency: string | null;
  status: string | null;
  publish_status: string | null;
  source_channel: string | null;
  verified_by: string | null;
  verified_at: string | null;
  updated_at: string | null;
  price_per_sqm: number | null;
}

export interface ChangeRow {
  id: number;
  listing_id: string;
  listing_code: string | null;
  field: string;
  old_value: string | null;
  new_value: string | null;
  actor: string;
  actor_kind: 'human' | 'agent' | 'bot' | 'unknown';
  source: string;
  changed_at: string;
}

export interface ListQuery {
  search?: string;
  publish?: string;
  source?: string;
  limit: number;
  offset: number;
}

export class GridWriteError extends Error {
  status: number;
  code: string;
  /** Set when the database refused the write for a reason the row should show. */
  gateReason: string | null;

  constructor(message: string, status = 400, code = 'invalid', gateReason: string | null = null) {
    super(message);
    this.name = 'GridWriteError';
    this.status = status;
    this.code = code;
    this.gateReason = gateReason;
  }
}

export interface UnitsGridStore {
  kind: StoreKind;
  /**
   * One page of units.
   *
   * `total` is deliberately NOT counted on the read path: an exact count over
   * 31,178 rows costs seconds, and the page used to paint "0-0 of 0" while it
   * waited — a wrong-looking zero that reads as broken. The page asks for one
   * row more than it shows and uses `hasMore` to decide whether Next works;
   * a caller that really wants the number passes `withTotal`.
   */
  list(query: ListQuery & { withTotal?: boolean }): Promise<{ units: GridUnit[]; hasMore: boolean; total: number | null }>;
  changes(options: { afterId?: number; beforeId?: number; listingId?: string; limit: number }): Promise<ChangeRow[]>;
  edit(input: {
    listingId: string;
    field: GridFieldKey;
    value: string | null;
    actor: ChangeActor;
    source: string;
  }): Promise<{ unit: GridUnit; change: ChangeRow | null }>;
  undo(input: { changeId: number; actor: ChangeActor }): Promise<{ unit: GridUnit; change: ChangeRow | null }>;
}

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** A database row → the shape the grid renders. */
export function toGridUnit(row: Record<string, unknown>): GridUnit {
  return {
    id: String(row.id ?? ''),
    code: (row.code as string | null) ?? (row.reference_code as string | null) ?? null,
    compound: (row.compound as string | null) ?? null,
    location_area: (row.location_area as string | null) ?? null,
    property_type: (row.property_type as string | null) ?? null,
    deal_type: (row.deal_type as string | null) ?? null,
    bedrooms: num(row.bedrooms),
    bathrooms: num(row.bathrooms),
    area_sqm: num(row.area_sqm),
    price: num(row.price),
    price_currency: (row.price_currency as string | null) ?? null,
    status: (row.status as string | null) ?? null,
    publish_status: (row.publish_status as string | null) ?? null,
    source_channel: (row.source_channel as string | null) ?? null,
    verified_by: (row.verified_by as string | null) ?? null,
    verified_at: row.verified_at ? String(row.verified_at) : null,
    updated_at: row.updated_at ? String(row.updated_at) : null,
    price_per_sqm: pricePerSqm(row.price, row.area_sqm),
  };
}

function toChangeRow(row: Record<string, unknown>): ChangeRow {
  const kind = String(row.actor_kind ?? 'unknown');
  return {
    id: Number(row.id),
    listing_id: String(row.listing_id ?? ''),
    listing_code: (row.listing_code as string | null) ?? null,
    field: String(row.field ?? ''),
    old_value: row.old_value === null || row.old_value === undefined ? null : String(row.old_value),
    new_value: row.new_value === null || row.new_value === undefined ? null : String(row.new_value),
    actor: String(row.actor ?? 'unknown'),
    actor_kind: (['human', 'agent', 'bot'].includes(kind) ? kind : 'unknown') as ChangeRow['actor_kind'],
    source: String(row.source ?? 'database'),
    changed_at: String(row.changed_at ?? ''),
  };
}

/** PostgREST filter values are comma/paren separated: strip the separators. */
function safeFilterText(value: string): string {
  return value.replace(/[%,()*"\\]/g, ' ').trim().slice(0, 80);
}

// ── the real one ────────────────────────────────────────────────────────────
class DatabaseStore implements UnitsGridStore {
  kind: StoreKind = 'database';

  async list({ search, publish, source, limit, offset, withTotal }: ListQuery & { withTotal?: boolean }) {
    const supabase = getSupabaseAdmin();
    // One row more than the page: its presence is the paging signal, and it
    // costs one row instead of an exact count over the whole table.
    let query = supabase
      .from('listings')
      .select(GRID_SELECT.join(','))
      .order('updated_at', { ascending: false })
      .range(offset, offset + limit);

    if (search) {
      const term = safeFilterText(search);
      if (term) {
        query = query.or(`code.ilike.%${term}%,compound.ilike.%${term}%,property_type.ilike.%${term}%`);
      }
    }
    if (publish) query = query.eq('publish_status', publish);
    if (source) query = query.eq('source_channel', source);

    const { data, error } = await query;
    if (error) {
      logger.error('[units-grid] list failed', error);
      throw new GridWriteError(error.message, 500, 'read_failed');
    }
    const rows = (data ?? []).map((row) => toGridUnit(row as unknown as Record<string, unknown>));
    const hasMore = rows.length > limit;

    // The exact count only when a caller asks for it: it is the slow part.
    let total: number | null = null;
    if (withTotal) {
      const { count } = await supabase.from('listings').select('id', { count: 'exact', head: true });
      total = count ?? null;
    }

    return { units: rows.slice(0, limit), hasMore, total };
  }

  async changes({ afterId, beforeId, listingId, limit }: { afterId?: number; beforeId?: number; listingId?: string; limit: number }) {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from('listing_change_log')
      .select('id,listing_id,listing_code,field,old_value,new_value,actor,actor_kind,source,changed_at')
      .order('id', { ascending: false })
      .limit(limit);
    if (afterId) query = query.gt('id', afterId);
    // Older than the oldest row on screen: how the feed goes further back.
    if (beforeId) query = query.lt('id', beforeId);
    if (listingId) query = query.eq('listing_id', listingId);

    const { data, error } = await query;
    if (error) {
      logger.error('[units-grid] change feed failed', error);
      throw new GridWriteError(error.message, 500, 'read_failed');
    }
    return (data ?? []).map((row) => toChangeRow(row as Record<string, unknown>));
  }

  async edit(input: {
    listingId: string;
    field: GridFieldKey;
    value: string | null;
    actor: ChangeActor;
    source: string;
  }) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc('apply_listing_edit', {
      p_id: input.listingId,
      p_patch: { [input.field]: input.value },
      p_actor: input.actor.actor,
      p_actor_kind: input.actor.kind,
      p_source: input.source,
    });

    if (error) throw mapDbWriteError(error.message);

    const unit = toGridUnit(data as Record<string, unknown>);
    const [change] = await this.changes({ listingId: input.listingId, limit: 1 });
    return { unit, change: change ?? null };
  }

  async undo({ changeId, actor }: { changeId: number; actor: ChangeActor }) {
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase
      .from('listing_change_log')
      .select('id,listing_id,field,old_value,new_value,actor')
      .eq('id', changeId)
      .maybeSingle();

    if (error) throw new GridWriteError(error.message, 500, 'read_failed');
    if (!row) throw new GridWriteError('That change does not exist', 404, 'change_not_found');

    const field = String(row.field ?? '');
    if (!(GRID_EDITABLE as readonly string[]).includes(field)) {
      throw new GridWriteError(`"${field}" is not an editable field, so it cannot be undone here`, 422, 'field_not_allowed');
    }

    return this.edit({
      listingId: String(row.listing_id),
      field: field as GridFieldKey,
      value: row.old_value === null || row.old_value === undefined ? null : String(row.old_value),
      actor,
      source: 'undo',
    });
  }
}

const GRID_EDITABLE = [
  'price',
  'area_sqm',
  'bedrooms',
  'bathrooms',
  'property_type',
  'deal_type',
  'status',
  'publish_status',
  'price_currency',
] as const;

/** A Postgres error from apply_listing_edit → the message the grid shows. */
export function mapDbWriteError(message: string): GridWriteError {
  const text = String(message ?? '');
  if (/price-sanity gate/i.test(text)) {
    return new GridWriteError(text, 422, 'price_gate_blocked', text);
  }
  if (/is not an editable field/i.test(text)) {
    return new GridWriteError(text, 422, 'field_not_allowed');
  }
  if (/no listing with id/i.test(text)) {
    return new GridWriteError(text, 404, 'listing_not_found');
  }
  return new GridWriteError(text || 'The database refused the write', 500, 'write_failed');
}

// ── the preview one (no database credentials needed) ────────────────────────
interface LocalState {
  units: Array<Record<string, unknown>>;
  changes: ChangeRow[];
  nextChangeId: number;
}

class LocalPreviewStore implements UnitsGridStore {
  kind: StoreKind = 'local_preview';
  private file: string;
  private cache: LocalState | null = null;

  constructor(file?: string) {
    this.file = file ?? process.env.UNITS_GRID_LOCAL_FILE ?? path.join(process.cwd(), '.local', 'units-grid.json');
  }

  private async load(): Promise<LocalState> {
    if (this.cache) return this.cache;
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Partial<LocalState>;
      this.cache = {
        units: Array.isArray(parsed.units) ? parsed.units : [],
        changes: Array.isArray(parsed.changes) ? parsed.changes : [],
        nextChangeId: Number(parsed.nextChangeId) || 1,
      };
    } catch {
      this.cache = { units: [], changes: [], nextChangeId: 1 };
    }
    return this.cache;
  }

  private async save(state: LocalState): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(state, null, 2), 'utf8');
    this.cache = state;
  }

  async list({ search, publish, source, limit, offset }: ListQuery) {
    // The preview store knows its own size; withTotal is a database concern.
    const state = await this.load();
    const term = (search ?? '').trim().toLowerCase();
    const rows = state.units
      .filter((row) => {
        if (publish && String(row.publish_status ?? '') !== publish) return false;
        if (source && String(row.source_channel ?? '') !== source) return false;
        if (!term) return true;
        return [row.code, row.compound, row.property_type]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(term);
      })
      .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')));
    return {
      units: rows.slice(offset, offset + limit).map(toGridUnit),
      hasMore: rows.length > offset + limit,
      total: rows.length,
    };
  }

  async changes({ afterId, beforeId, listingId, limit }: { afterId?: number; beforeId?: number; listingId?: string; limit: number }) {
    const state = await this.load();
    return state.changes
      .filter((c) => (afterId ? c.id > afterId : true))
      .filter((c) => (beforeId ? c.id < beforeId : true))
      .filter((c) => (listingId ? c.listing_id === listingId : true))
      .sort((a, b) => b.id - a.id)
      .slice(0, limit);
  }

  async edit(input: {
    listingId: string;
    field: GridFieldKey;
    value: string | null;
    actor: ChangeActor;
    source: string;
  }) {
    const state = await this.load();
    const row = state.units.find((u) => String(u.id) === input.listingId);
    if (!row) throw new GridWriteError('No listing with that id', 404, 'listing_not_found');
    if (!(GRID_EDITABLE as readonly string[]).includes(input.field)) {
      throw new GridWriteError(`${input.field} is not an editable field`, 422, 'field_not_allowed');
    }

    const before = { ...row };
    const after: Record<string, unknown> = { ...row, [input.field]: input.value, updated_at: new Date().toISOString() };

    const verdict = judgePriceGate(before, after);
    if (verdict.blocked) throw new GridWriteError(verdict.reason, 422, 'price_gate_blocked', verdict.reason);

    Object.assign(row, after);

    const change: ChangeRow = {
      id: state.nextChangeId++,
      listing_id: input.listingId,
      listing_code: (row.code as string | null) ?? null,
      field: input.field,
      old_value: before[input.field] === null || before[input.field] === undefined ? null : String(before[input.field]),
      new_value: input.value,
      actor: input.actor.actor,
      actor_kind: input.actor.kind,
      source: input.source,
      changed_at: new Date().toISOString(),
    };
    state.changes.unshift(change);
    await this.save(state);
    return { unit: toGridUnit(row), change };
  }

  async undo({ changeId, actor }: { changeId: number; actor: ChangeActor }) {
    const state = await this.load();
    const change = state.changes.find((c) => c.id === changeId);
    if (!change) throw new GridWriteError('That change does not exist', 404, 'change_not_found');
    if (!(GRID_EDITABLE as readonly string[]).includes(change.field)) {
      throw new GridWriteError(`"${change.field}" is not an editable field, so it cannot be undone here`, 422, 'field_not_allowed');
    }
    return this.edit({
      listingId: change.listing_id,
      field: change.field as GridFieldKey,
      value: change.old_value,
      actor,
      source: 'undo',
    });
  }
}

/** Which store this process uses. Never 'local_preview' in production. */
export function isLocalPreview(): boolean {
  return process.env.UNITS_GRID_LOCAL_STORE === '1' && process.env.NODE_ENV !== 'production';
}

let store: UnitsGridStore | null = null;

export function getUnitsGridStore(): UnitsGridStore {
  if (!store) store = isLocalPreview() ? new LocalPreviewStore() : new DatabaseStore();
  return store;
}
