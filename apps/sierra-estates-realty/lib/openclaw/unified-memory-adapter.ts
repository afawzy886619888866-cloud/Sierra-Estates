/**
 * Unified Memory Adapter for Leila (line-2) and OpenClaw COO.
 *
 * Eliminates `client_memory` PGRST205 404 errors by routing BOTH Leila and
 * OpenClaw through the already-live `public.unified_memory` table on canonical
 * Supabase project `tyubilswpgmyjiaiyogh` via `@sierra-estates/db`.
 *
 * Structured scopes:
 *   - `client_memory`: shared multi-turn client preferences & cited units
 *     between Leila (`line-2`) and OpenClaw Role 2 (Super-Broker Concierge).
 *   - `ecc_memory`: Episodic Context Cache episodes, entities, and compact
 *     external context pointers.
 *   - `ceo_briefings`: daily KPI, ops watchdog, and optimization digests for
 *     Ahmed Fawzy (`line-2` CEO Mode).
 *
 * R3 honesty: a failed write always returns `{ ok: false, error }`.
 * R51 safety: never reads service-role env vars directly; delegates exclusively
 * to `@sierra-estates/db`.
 */

import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';

export const ACTIVE_SUPABASE_REF = 'tyubilswpgmyjiaiyogh';
export const RETIRED_SUPABASE_REF = 'gaxfqcietzoonlmatiot';

export const UNIFIED_MEMORY_TABLE = 'unified_memory' as const;
export const UNIFIED_MEMORY_SCOPES = ['client_memory', 'ecc_memory', 'ceo_briefings'] as const;
export type UnifiedMemoryScope = (typeof UNIFIED_MEMORY_SCOPES)[number];

export const SHARED_MEMORY_AGENT_BY_SCOPE: Record<UnifiedMemoryScope, string> = {
  client_memory: 'sierra-line2-shared',
  ecc_memory: 'ecc-memory-engine',
  ceo_briefings: 'openclaw-coo',
};

export interface UnifiedMemoryRecord<T = Record<string, unknown>> {
  agentId: string;
  scope: UnifiedMemoryScope;
  key: string;
  value: T;
  source: string;
  sessionId?: string | null;
  updatedAt: string;
}

export interface UnifiedMemoryWriteResult {
  ok: boolean;
  table: typeof UNIFIED_MEMORY_TABLE;
  scope: UnifiedMemoryScope;
  agentId: string;
  key: string;
  updatedAt: string;
  error?: string;
}

export interface UnifiedMemoryStoreClient {
  read<T = Record<string, unknown>>(params: {
    agentId: string;
    scope: UnifiedMemoryScope;
    key: string;
  }): Promise<UnifiedMemoryRecord<T> | null>;
  list<T = Record<string, unknown>>(params: {
    scope: UnifiedMemoryScope;
    agentId?: string;
    keyPrefix?: string;
    limit?: number;
  }): Promise<Array<UnifiedMemoryRecord<T>>>;
  write<T = Record<string, unknown>>(record: UnifiedMemoryRecord<T>): Promise<{ ok: boolean; error?: string }>;
}

/** Normalize a scope + identifier into a deterministic `unified_memory` key. */
export function buildScopedMemoryKey(scope: UnifiedMemoryScope, rawKey: string): string {
  const cleaned = String(rawKey || '')
    .trim()
    .replace(/\s+/g, '_');
  if (!cleaned) {
    throw new Error(`Cannot build unified_memory key for scope "${scope}" from an empty identifier.`);
  }
  const prefix = `${scope}:`;
  return cleaned.startsWith(prefix) ? cleaned : `${prefix}${cleaned}`;
}

/** Guard against ever targeting the retired Supabase project. */
export function assertCanonicalSupabaseEnv(env: Record<string, string | undefined> = process.env): void {
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  if (url && url.includes(RETIRED_SUPABASE_REF)) {
    throw new Error(
      `[unified-memory-adapter] Refusing retired Supabase ref ${RETIRED_SUPABASE_REF}. Active ref is ${ACTIVE_SUPABASE_REF}.`,
    );
  }
}

/**
 * Default live store backed by `public.unified_memory` through `@sierra-estates/db`.
 * Never queries `client_memory` (prevents PGRST205 404).
 */
export function createSupabaseUnifiedMemoryStore(): UnifiedMemoryStoreClient {
  assertCanonicalSupabaseEnv();

  const getClient = () => {
    if (!isSupabaseAdminConfigured()) return null;
    try {
      const sb = getSupabaseAdmin();
      return sb && typeof sb.from === 'function' ? sb : null;
    } catch {
      return null;
    }
  };

  return {
    async read<T = Record<string, unknown>>({
      agentId,
      scope,
      key,
    }: {
      agentId: string;
      scope: UnifiedMemoryScope;
      key: string;
    }) {
      const sb = getClient();
      if (!sb) return null;

      const { data, error } = await sb
        .from(UNIFIED_MEMORY_TABLE)
        .select('agent_id, category, key, value, source, session_id, updated_at')
        .eq('agent_id', agentId)
        .eq('key', key)
        .limit(1);

      if (error || !Array.isArray(data) || data.length === 0) return null;
      const row = data[0] as Record<string, unknown>;
      return {
        agentId: String(row.agent_id ?? agentId),
        scope: (UNIFIED_MEMORY_SCOPES.includes(row.category as UnifiedMemoryScope)
          ? (row.category as UnifiedMemoryScope)
          : scope),
        key: String(row.key ?? key),
        value: (row.value ?? {}) as T,
        source: String(row.source ?? agentId),
        sessionId: typeof row.session_id === 'string' ? row.session_id : null,
        updatedAt: String(row.updated_at ?? new Date().toISOString()),
      };
    },

    async list<T = Record<string, unknown>>({
      scope,
      agentId,
      keyPrefix,
      limit = 25,
    }: {
      scope: UnifiedMemoryScope;
      agentId?: string;
      keyPrefix?: string;
      limit?: number;
    }) {
      const sb = getClient();
      if (!sb) return [];

      let query = sb
        .from(UNIFIED_MEMORY_TABLE)
        .select('agent_id, category, key, value, source, session_id, updated_at')
        .eq('category', scope)
        .order('updated_at', { ascending: false })
        .limit(Math.min(100, Math.max(1, limit)));

      if (agentId) query = query.eq('agent_id', agentId);
      if (keyPrefix) query = query.ilike('key', `${keyPrefix}%`);

      const { data, error } = await query;
      if (error || !Array.isArray(data)) return [];

      return (data as Array<Record<string, unknown>>).map((row) => ({
        agentId: String(row.agent_id ?? ''),
        scope,
        key: String(row.key ?? ''),
        value: (row.value ?? {}) as T,
        source: String(row.source ?? ''),
        sessionId: typeof row.session_id === 'string' ? row.session_id : null,
        updatedAt: String(row.updated_at ?? ''),
      }));
    },

    async write<T = Record<string, unknown>>(record: UnifiedMemoryRecord<T>) {
      const sb = getClient();
      if (!sb) {
        return { ok: false, error: 'supabase_admin_not_configured' };
      }

      const { error } = await sb.from(UNIFIED_MEMORY_TABLE).upsert(
        {
          agent_id: record.agentId,
          session_id: record.sessionId ?? null,
          category: record.scope,
          key: record.key,
          value: record.value,
          source: record.source,
          updated_at: record.updatedAt,
        },
        { onConflict: 'agent_id,key' },
      );

      if (error) {
        return { ok: false, error: error.message };
      }
      return { ok: true };
    },
  };
}

/** In-memory store implementation for deterministic unit tests and dry-runs. */
export function createInMemoryUnifiedMemoryStore(): UnifiedMemoryStoreClient {
  const rows = new Map<string, UnifiedMemoryRecord<unknown>>();

  return {
    async read<T = Record<string, unknown>>({
      agentId,
      key,
    }: {
      agentId: string;
      scope: UnifiedMemoryScope;
      key: string;
    }) {
      const found = rows.get(`${agentId}::${key}`);
      return found ? (found as UnifiedMemoryRecord<T>) : null;
    },
    async list<T = Record<string, unknown>>({
      scope,
      agentId,
      keyPrefix,
      limit = 25,
    }: {
      scope: UnifiedMemoryScope;
      agentId?: string;
      keyPrefix?: string;
      limit?: number;
    }) {
      const matches: Array<UnifiedMemoryRecord<T>> = [];
      for (const row of rows.values()) {
        if (row.scope !== scope) continue;
        if (agentId && row.agentId !== agentId) continue;
        if (keyPrefix && !row.key.startsWith(keyPrefix)) continue;
        matches.push(row as UnifiedMemoryRecord<T>);
      }
      return matches
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .slice(0, limit);
    },
    async write<T = Record<string, unknown>>(record: UnifiedMemoryRecord<T>) {
      rows.set(`${record.agentId}::${record.key}`, record);
      return { ok: true };
    },
  };
}

/**
 * High-level scoped memory adapter shared by Leila (`line-2`) and OpenClaw COO.
 */
export class UnifiedMemoryAdapter {
  private readonly store: UnifiedMemoryStoreClient;

  constructor(store: UnifiedMemoryStoreClient = createSupabaseUnifiedMemoryStore()) {
    this.store = store;
  }

  public async readScope<T = Record<string, unknown>>(
    scope: UnifiedMemoryScope,
    rawKey: string,
    agentId = SHARED_MEMORY_AGENT_BY_SCOPE[scope],
  ): Promise<T | null> {
    const key = buildScopedMemoryKey(scope, rawKey);
    const record = await this.store.read<T>({ agentId, scope, key });
    return record ? record.value : null;
  }

  public async writeScope<T = Record<string, unknown>>(params: {
    scope: UnifiedMemoryScope;
    rawKey: string;
    value: T;
    source: string;
    agentId?: string;
    sessionId?: string | null;
  }): Promise<UnifiedMemoryWriteResult> {
    const agentId = params.agentId ?? SHARED_MEMORY_AGENT_BY_SCOPE[params.scope];
    const key = buildScopedMemoryKey(params.scope, params.rawKey);
    const updatedAt = new Date().toISOString();

    const result = await this.store.write<T>({
      agentId,
      scope: params.scope,
      key,
      value: params.value,
      source: params.source,
      sessionId: params.sessionId ?? null,
      updatedAt,
    });

    return {
      ok: result.ok,
      table: UNIFIED_MEMORY_TABLE,
      scope: params.scope,
      agentId,
      key,
      updatedAt,
      ...(result.error ? { error: result.error } : {}),
    };
  }

  public async listScope<T = Record<string, unknown>>(
    scope: UnifiedMemoryScope,
    options?: { agentId?: string; keyPrefix?: string; limit?: number },
  ): Promise<Array<UnifiedMemoryRecord<T>>> {
    const prefixed = options?.keyPrefix ? buildScopedMemoryKey(scope, options.keyPrefix) : undefined;
    return this.store.list<T>({
      scope,
      agentId: options?.agentId,
      keyPrefix: prefixed,
      limit: options?.limit,
    });
  }

  // ── Convenience Helpers for the 3 Canonical Scopes ────────────────────────

  public readClientMemory<T = Record<string, unknown>>(clientPhone: string): Promise<T | null> {
    return this.readScope<T>('client_memory', clientPhone, SHARED_MEMORY_AGENT_BY_SCOPE.client_memory);
  }

  public writeClientMemory<T = Record<string, unknown>>(
    clientPhone: string,
    value: T,
    source: 'leila-line2' | 'openclaw-super-broker' | string = 'leila-line2',
  ): Promise<UnifiedMemoryWriteResult> {
    return this.writeScope<T>({
      scope: 'client_memory',
      rawKey: clientPhone,
      value,
      source,
      agentId: SHARED_MEMORY_AGENT_BY_SCOPE.client_memory,
      sessionId: clientPhone,
    });
  }

  public readEccMemory<T = Record<string, unknown>>(entityKey: string): Promise<T | null> {
    return this.readScope<T>('ecc_memory', entityKey, SHARED_MEMORY_AGENT_BY_SCOPE.ecc_memory);
  }

  public writeEccMemory<T = Record<string, unknown>>(
    entityKey: string,
    value: T,
    source = 'ecc-memory-engine',
  ): Promise<UnifiedMemoryWriteResult> {
    return this.writeScope<T>({
      scope: 'ecc_memory',
      rawKey: entityKey,
      value,
      source,
      agentId: SHARED_MEMORY_AGENT_BY_SCOPE.ecc_memory,
      sessionId: entityKey,
    });
  }

  public writeCeoBriefing<T = Record<string, unknown>>(
    briefingKey: string,
    value: T,
    source = 'openclaw-ceo-watchdog',
  ): Promise<UnifiedMemoryWriteResult> {
    return this.writeScope<T>({
      scope: 'ceo_briefings',
      rawKey: briefingKey,
      value,
      source,
      agentId: SHARED_MEMORY_AGENT_BY_SCOPE.ceo_briefings,
    });
  }

  public listCeoBriefings<T = Record<string, unknown>>(limit = 10): Promise<Array<UnifiedMemoryRecord<T>>> {
    return this.listScope<T>('ceo_briefings', {
      agentId: SHARED_MEMORY_AGENT_BY_SCOPE.ceo_briefings,
      limit,
    });
  }
}
