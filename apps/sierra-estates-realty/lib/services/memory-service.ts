import { getRecord, getSupabaseAdmin, isSupabaseAdminConfigured, updateRecord } from '@sierra-estates/db';
import { COLLECTIONS } from '../models/schema';
import {
  eccMemory,
  openMemoryClient,
  sharedMemory,
  validateMemorySafety,
  type AgentName,
} from '@sierra-estates/memory-engine';

export interface UnifiedRememberInput {
  agentId: string;
  category: string;
  key: string;
  value: Record<string, unknown>;
  source?: string;
  ttlSeconds?: number;
  sessionId?: string;
}

export interface UnifiedRecallItem {
  id: string;
  agentId: string;
  category: string | null;
  key: string;
  value: Record<string, unknown>;
  source: string | null;
  updatedAt: string;
}

export interface OneBigBrainSnapshot {
  status: 'online' | 'degraded';
  unifiedCount: number;
  recentUnified: UnifiedRecallItem[];
  brokerSoulReadOnlyCount: number;
  brokerSoulTopSubjects: Array<{ kind: string; scope: string; subject: string | null }>;
  eccStats: ReturnType<typeof eccMemory.getStats>;
  latestIdleImprove: UnifiedRecallItem | null;
  latestGithubRadar: UnifiedRecallItem | null;
  capturedAt: string;
}

/**
 * SIERRA ESTATES NEURAL MEMORY HUB
 * Purpose: Global learning across all deals and lead rejections.
 * Wired with Supabase, SharedMemoryBus, and OpenMemory HSG.
 */
export class MemoryService {
  
  /**
   * Records a "Negative Signal" (Objection) and updates global intelligence.
   */
  static async recordRejection(leadId: string, unitId: string, reason: string) {
    const category = this.categorizeReason(reason);

    // 1. Update the lead's private memory.
    // `intelligence` is one JSONB column, so both dotted paths address the same
    // object and arrayUnion becomes an explicit append. These entries each
    // carry their own context, so they are not deduped — arrayUnion on object
    // values never collapsed them either.
    try {
      const lead = await getRecord<{ intelligence?: Record<string, any> }>(
        COLLECTIONS.stakeholders,
        leadId
      );
      const intelligence: Record<string, any> = { ...(lead?.intelligence ?? {}) };
      intelligence.objections = [
        ...(intelligence.objections ?? []),
        { unitId, reason, timestamp: new Date().toISOString() },
      ];
      intelligence.memory = {
        ...(intelligence.memory ?? {}),
        negativeSignals: [
          ...(intelligence.memory?.negativeSignals ?? []),
          { category, description: reason, importance: 0.8 },
        ],
      };
      await updateRecord(COLLECTIONS.stakeholders, leadId, { intelligence });

      // 2. Update global intelligence patterns. increment() was atomic, so the
      // counter is bumped inside a single statement rather than read-modify-write.
      const { error } = await getSupabaseAdmin().rpc('bump_rejection_stat', {
        p_id: 'global_patterns',
        p_category: category,
      });
      if (error) throw new Error(error.message);
    } catch (dbErr) {
      console.warn('[MemoryService] Database update warning:', dbErr);
    }

    // 3. Wire into SharedMemoryBus
    try {
      await sharedMemory.write(
        `objection:${leadId}:${unitId}`,
        { leadId, unitId, reason, category, timestamp: new Date().toISOString() },
        { author: 'closer', tags: ['objection', category], ttlSeconds: 86400 * 30 }
      );
    } catch (smErr) {
      console.warn('[MemoryService] SharedMemoryBus write warning:', smErr);
    }

    // 4. Wire semantic indexing into OpenMemory
    try {
      await openMemoryClient.add(
        `Lead ${leadId} rejected unit ${unitId} due to ${category}: "${reason}"`,
        {
          userId: leadId,
          projectId: 'sierra-estates',
          tags: ['objection', category, unitId],
          metadata: { leadId, unitId, category, reason }
        }
      );
    } catch (omErr) {
      console.warn('[MemoryService] OpenMemory add warning:', omErr);
    }
  }

  /**
   * Fetches global trends to inform AI prompts.
   */
  static async getGlobalTrends() {
    try {
      // Check shared memory bus cache first
      const cachedTrends = await sharedMemory.read('global:patterns');
      if (cachedTrends) return cachedTrends;
    } catch (cacheErr) {
      console.warn('[MemoryService] Cache read failed:', cacheErr);
    }

    try {
      const data = await getRecord(COLLECTIONS.intelligence, 'global_patterns');
      if (data) {
        await sharedMemory.write('global:patterns', data, { author: 'admin', ttlSeconds: 300 })
          .catch((writeErr) => console.warn('[MemoryService] Cache write failed:', writeErr));
      }
      return data;
    } catch {
      return null;
    }
  }

  /**
   * Unified "One Big Brain" writer: enforces secret/control-char safety,
   * publishes onto SharedMemoryBus, and upserts into Supabase `unified_memory`.
   *
   * `ok` answers for the durable write only: it is true once the row is in
   * `unified_memory`, and false when that write failed or no database client
   * is configured - a copy in the per-isolate bus is not a remembered fact
   * (RULES.md R3, R71). `storedIn` says what was written anyway.
   *
   * Before 2027-01-01 this answered `ok: storedIn.length > 0` when the upsert
   * failed, so every failed durable write read as a success whenever the bus
   * write had worked - including a whole writer camp failing on every call
   * against the other `unified_memory` shape.
   */
  static async rememberUnified(input: UnifiedRememberInput): Promise<{
    ok: boolean;
    id: string;
    storedIn: string[];
    error?: string;
  }> {
    const id = `${input.agentId}:${input.key}`;
    const storedIn: string[] = [];
    const serialized = JSON.stringify(input.value ?? {});

    try {
      validateMemorySafety(`${input.agentId}:${input.category}:${input.key}`, serialized);
    } catch (err) {
      return {
        ok: false,
        id,
        storedIn: [],
        error: err instanceof Error ? err.message : 'blocked_unsafe_memory_content',
      };
    }

    try {
      await sharedMemory.write(id, input.value, {
        author: this.mapToBusAuthor(input.agentId),
        tags: [input.category, input.agentId],
        ...(input.ttlSeconds ? { ttlSeconds: input.ttlSeconds } : {}),
      });
      storedIn.push('sharedMemory');
    } catch (smErr) {
      console.warn('[MemoryService] Unified SharedMemoryBus write warning:', smErr);
    }

    // A durable write that failed takes the value this call just put on the bus
    // back off it, so the cache never holds a fact that is not in the database.
    const unpersisted = async (): Promise<void> => {
      if (!storedIn.includes('sharedMemory')) return;
      try {
        await sharedMemory.delete(id);
      } catch (evictErr) {
        console.warn('[MemoryService] Unified SharedMemoryBus evict warning:', evictErr);
      }
      storedIn.splice(storedIn.indexOf('sharedMemory'), 1);
    };

    const sb = this.safeSupabaseAdmin();
    if (!sb) {
      return { ok: false, id, storedIn, error: 'unified_memory_unavailable' };
    }
    try {
      const nowIso = new Date().toISOString();
      const expiresAt = input.ttlSeconds
        ? new Date(Date.now() + input.ttlSeconds * 1000).toISOString()
        : null;
      const { error } = await sb.from('unified_memory').upsert(
        {
          id,
          agent_id: input.agentId,
          session_id: input.sessionId ?? null,
          category: input.category,
          key: input.key,
          value: input.value,
          source: input.source ?? input.agentId,
          ttl_seconds: input.ttlSeconds ?? null,
          expires_at: expiresAt,
          updated_at: nowIso,
        },
        { onConflict: 'id' },
      );
      if (error) {
        await unpersisted();
        return { ok: false, id, storedIn, error: error.message };
      }
    } catch (dbErr) {
      await unpersisted();
      return {
        ok: false,
        id,
        storedIn,
        error: dbErr instanceof Error ? dbErr.message : 'unified_memory_write_failed',
      };
    }
    storedIn.push('supabase:unified_memory');
    return { ok: true, id, storedIn };
  }

  /**
   * Unified "One Big Brain" reader over Supabase `unified_memory`.
   * Returns honest `[]` when unconfigured or empty (never fabricated).
   */
  static async recallUnified(opts: {
    category?: string;
    agentId?: string;
    keyPrefix?: string;
    limit?: number;
  } = {}): Promise<UnifiedRecallItem[]> {
    const sb = this.safeSupabaseAdmin();
    if (!sb) return [];

    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    try {
      let query = sb
        .from('unified_memory')
        .select('id, agent_id, category, key, value, source, updated_at, expires_at')
        .order('updated_at', { ascending: false })
        .limit(limit);

      if (opts.category) query = query.eq('category', opts.category);
      if (opts.agentId) query = query.eq('agent_id', opts.agentId);
      if (opts.keyPrefix) query = query.ilike('key', `${opts.keyPrefix}%`);

      const { data, error } = await query;
      if (error || !Array.isArray(data)) return [];

      const nowMs = Date.now();
      return (data as Array<Record<string, unknown>>)
        .filter((row) => !row.expires_at || Date.parse(String(row.expires_at)) > nowMs)
        .map((row) => ({
          id: String(row.id ?? ''),
          agentId: String(row.agent_id ?? ''),
          category: typeof row.category === 'string' ? row.category : null,
          key: String(row.key ?? ''),
          value: row.value && typeof row.value === 'object' ? (row.value as Record<string, unknown>) : {},
          source: typeof row.source === 'string' ? row.source : null,
          updatedAt: String(row.updated_at ?? ''),
        }));
    } catch {
      return [];
    }
  }

  static async getLatestGithubRadar(): Promise<{ value: Record<string, unknown>; updatedAt: string } | null> {
    const rows = await this.recallUnified({ keyPrefix: 'github_daily_radar_latest', limit: 1 });
    if (!rows.length) return null;
    return { value: rows[0].value, updatedAt: rows[0].updatedAt };
  }

  /**
   * Holistic snapshot uniting `unified_memory`, read-only `broker_memory_entries`
   * summary (never mutating protected Lane B `broker-soul`), and local ECC stats.
   */
  static async getBrainSnapshot(): Promise<OneBigBrainSnapshot> {
    const capturedAt = new Date().toISOString();
    const eccStats = eccMemory.getStats();
    const sb = this.safeSupabaseAdmin();

    const recentUnified = await this.recallUnified({ limit: 15 });
    let unifiedCount = recentUnified.length;
    let brokerSoulReadOnlyCount = 0;
    let brokerSoulTopSubjects: OneBigBrainSnapshot['brokerSoulTopSubjects'] = [];

    if (sb) {
      try {
        const { count } = await sb
          .from('unified_memory')
          .select('id', { count: 'exact', head: true });
        if (typeof count === 'number') unifiedCount = count;
      } catch {}

      try {
        const { data, count } = await sb
          .from('broker_memory_entries')
          .select('kind, scope, subject', { count: 'exact' })
          .eq('status', 'active')
          .order('importance', { ascending: false })
          .limit(5);
        if (typeof count === 'number') brokerSoulReadOnlyCount = count;
        if (Array.isArray(data)) {
          brokerSoulTopSubjects = (data as Array<Record<string, unknown>>).map((row) => ({
            kind: String(row.kind ?? 'fact'),
            scope: String(row.scope ?? 'global'),
            subject: typeof row.subject === 'string' ? row.subject : null,
          }));
        }
      } catch {}
    }

    const latestIdleImprove =
      recentUnified.find((r) => r.key === 'idle_self_improve_latest') ??
      (await this.recallUnified({ keyPrefix: 'idle_self_improve_latest', limit: 1 }))[0] ??
      null;
    const latestGithubRadar =
      recentUnified.find((r) => r.key === 'github_daily_radar_latest') ??
      (await this.recallUnified({ keyPrefix: 'github_daily_radar_latest', limit: 1 }))[0] ??
      null;

    return {
      status: sb ? 'online' : 'degraded',
      unifiedCount,
      recentUnified,
      brokerSoulReadOnlyCount,
      brokerSoulTopSubjects,
      eccStats,
      latestIdleImprove,
      latestGithubRadar,
      capturedAt,
    };
  }

  private static safeSupabaseAdmin() {
    try {
      if (typeof isSupabaseAdminConfigured === 'function' && !isSupabaseAdminConfigured()) {
        return null;
      }
      const sb = getSupabaseAdmin();
      if (!sb || typeof sb.from !== 'function') return null;
      return sb;
    } catch {
      return null;
    }
  }

  private static mapToBusAuthor(agentId: string): AgentName {
    const key = agentId.toLowerCase();
    if (key.includes('openclaw') || key.includes('advisor')) return 'openclaw';
    if (key.includes('harness') || key.includes('radar') || key.includes('insights')) return 'insights-agent';
    if (key.includes('harvest') || key.includes('scribe')) return 'the-scribe';
    if (key.includes('closer')) return 'closer';
    if (key.includes('hermes') || key.includes('whatsapp')) return 'hermes';
    if (key.includes('laila')) return 'laila';
    if (key.includes('admin')) return 'admin';
    return 'system';
  }

  private static categorizeReason(reason: string): string {
    const r = reason.toLowerCase();
    if (r.includes('price') || r.includes('expensive')) return 'price';
    if (r.includes('location') || r.includes('community')) return 'location';
    if (r.includes('finish') || r.includes('quality')) return 'finishing';
    if (r.includes('small') || r.includes('space') || r.includes('layout')) return 'layout';
    return 'other';
  }
}

