import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { DeepSeekHarness, BENCHMARK_SCENARIOS } from '@sierra-estates/deepseek-harness';
import { mempalace, brainRAG } from '@sierra-estates/memory-engine';
import { eccMemory } from '@/lib/eccMemoryEngine';
import { evaluatePropertyValuation } from '@/lib/valuationArbitrageEngine';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { MemoryService } from '@/lib/services/memory-service';
import { getApiFactoryQuotaSummary } from '@/lib/llm/agent-router';
import { hostFileUnavailable } from '@/lib/server/host-files';

export const dynamic = 'force-dynamic';

function unauthorized() {
  return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
}

const VAULT_DIR_CANDIDATES = [
  path.resolve(process.cwd(), 'docs/obsidian-vault'),
  path.resolve(process.cwd(), '../../docs/obsidian-vault'),
  path.resolve(process.cwd(), '../docs/obsidian-vault'),
];

/**
 * The vault lives on the operator's disk. `vaultDir: null` means this runtime
 * has no vault — which the response says out loud instead of reporting
 * "synchronized, 0 notes".
 */
function getVaultNotes(): { notes: any[]; vaultDir: string | null } {
  const vaultDir = VAULT_DIR_CANDIDATES.find(p => fs.existsSync(p));
  if (!vaultDir) return { notes: [], vaultDir: null };

  try {
    const files = fs.readdirSync(vaultDir).filter(f => f.endsWith('.md'));
    const notes = [];
    for (const file of files) {
      try {
        const fullPath = path.join(vaultDir, file);
        const content = fs.readFileSync(fullPath, 'utf8');
        const stat = fs.statSync(fullPath);

        // Extract tags like #compound or frontmatter tags
        const tagMatches = content.match(/#[a-zA-Z0-9_\-\/]+/g) || [];
        const tags = Array.from(new Set(tagMatches.map(t => t.replace('#', '')))).slice(0, 5);

        // Extract summary
        const lines = content.split('\n').filter(l => l.trim() && !l.startsWith('#'));
        const excerpt = lines[0] ? lines[0].slice(0, 160) : 'Knowledge note';

        notes.push({
          filename: file,
          title: file.replace('.md', ''),
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          tags: tags.length ? tags : ['sierra', 'real-estate', 'intelligence'],
          excerpt,
        });
      } catch {
        continue;
      }
    }
    return { notes, vaultDir };
  } catch (e) {
    console.warn('Failed to read vault notes:', String(e).replace(/[\r\n]/g, ' '));
    return { notes: [], vaultDir: null };
  }
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorized();

  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get('action');

    // 1. Read single note content
    if (action === 'note_content') {
      const file = searchParams.get('file');
      if (!file || !file.endsWith('.md')) {
        return NextResponse.json({ success: false, error: 'Invalid file parameter' }, { status: 400 });
      }

      // No vault on this runtime is a different answer from "that note does
      // not exist", and the caller cannot tell them apart from a 404.
      if (!VAULT_DIR_CANDIDATES.some((dir) => fs.existsSync(dir))) {
        return hostFileUnavailable({
          route: '/api/memory/brain?action=note_content',
          reads: 'the Obsidian vault of knowledge notes',
          path: VAULT_DIR_CANDIDATES[0],
          realFix: 'store the notes in the database (or KV) and read them there, instead of reading docs/obsidian-vault from the server disk',
        });
      }
      const possiblePaths = [
        path.resolve(process.cwd(), 'docs/obsidian-vault', file),
        path.resolve(process.cwd(), '../../docs/obsidian-vault', file),
      ];
      const targetPath = possiblePaths.find(p => fs.existsSync(p));
      if (!targetPath) {
        return NextResponse.json({ success: false, error: 'Note not found' }, { status: 404 });
      }

      const content = fs.readFileSync(targetPath, 'utf8');
      return NextResponse.json({ success: true, filename: file, content });
    }

    // 2. Search MemPalace
    if (action === 'mempalace_search') {
      const q = searchParams.get('q') || '';
      const room = searchParams.get('room') as any;
      const results = mempalace.search({ keyword: q, room, limit: 15 });
      return NextResponse.json({ success: true, count: results.length, results });
    }

    // 3. Query Brain RAG (Obsidian + ECC fusion)
    if (action === 'rag_query') {
      const q = searchParams.get('q') || 'luxury compound villa';
      const rag = brainRAG.queryBrainRAG(q);
      return NextResponse.json({ success: true, rag });
    }

    // 4. Unified "One Big Brain" recall over Supabase unified_memory
    if (action === 'unified_recall') {
      const category = searchParams.get('category') || undefined;
      const agentId = searchParams.get('agentId') || undefined;
      const keyPrefix = searchParams.get('keyPrefix') || undefined;
      const limitParam = parseInt(searchParams.get('limit') || '20', 10);
      const items = await MemoryService.recallUnified({
        category,
        agentId,
        keyPrefix,
        limit: Number.isFinite(limitParam) ? limitParam : 20,
      });
      return NextResponse.json({ success: true, count: items.length, items });
    }

    // 5. Latest Daily GitHub Radar suggestions from Unified Brain
    if (action === 'github_radar') {
      const radar = await MemoryService.getLatestGithubRadar();
      return NextResponse.json({ success: true, radar });
    }

    // Default: Gather holistic intelligence telemetry
    const vaultNotes = getVaultNotes();

    // MemPalace rooms summary
    const rooms = ['system', 'listings', 'leads', 'negotiations', 'general'] as const;
    const palaceOverview = rooms.map(room => {
      const entries = mempalace.listRoom(room);
      return {
        room,
        count: entries.length,
        recent: entries.slice(0, 3).map(e => ({
          id: e.id,
          drawer: e.drawer,
          content: e.content.slice(0, 120),
          timestamp: e.timestamp,
        })),
      };
    });

    // ECC overview. The durable tiers live in the records layer now, so they
    // are read once per isolate before the first read of this request.
    await eccMemory.hydrate();
    const entities = eccMemory.getAllEntities();
    const hotDeals = eccMemory.getHotDeals(10);
    const recentEpisodes = eccMemory.getRecentEpisodes(15);
    const stats = eccMemory.getStats();

    // DeepSeek scenarios overview
    const scenarios = BENCHMARK_SCENARIOS.map(s => ({
      id: s.id,
      category: s.category,
      prompt: s.prompt,
      maxLatencyMs: s.maxLatencyMs,
      minAccuracyScore: s.minAccuracyScore,
      expectedKeys: s.expectedOutputKeys,
    }));

    const [unifiedBrain, apiFactory] = await Promise.all([
      MemoryService.getBrainSnapshot().catch(() => null),
      getApiFactoryQuotaSummary().catch(() => null),
    ]);

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      unifiedBrain,
      apiFactory,
      deepseek: {
        model: 'deepseek-v3 / deepseek-chat',
        status: process.env.DEEPSEEK_API_KEY ? 'configured' : 'unconfigured',
        provider: 'DeepSeek Native API',
        totalScenarios: scenarios.length,
        scenarios,
      },
      // A vault that is not on this runtime is reported as unavailable, with
      // the reason. It used to read "synchronized" with zero notes, which is
      // the same shape as an empty vault.
      obsidian: vaultNotes.vaultDir
        ? {
            status: 'synchronized',
            vaultPath: vaultNotes.vaultDir,
            totalNotes: vaultNotes.notes.length,
            notes: vaultNotes.notes,
          }
        : {
            status: 'unavailable',
            vaultPath: null,
            reason:
              'the Obsidian vault is read from the server local disk (docs/obsidian-vault) and this runtime has none; ' +
              'real fix: move the notes to the database or KV',
            totalNotes: 0,
            notes: [],
          },
      ecc: {
        status: 'active',
        totalEntities: stats.totalEntities ?? entities.length,
        totalHotDeals: stats.totalHotDeals ?? hotDeals.length,
        totalEpisodes: stats.totalEpisodes ?? 0,
        workingSessions: stats.totalWorkingSessions ?? 0,
        hotDealThresholdPct: 8.0,
        entities: entities.slice(0, 8),
        hotDeals: hotDeals.slice(0, 6),
        recentEpisodes: recentEpisodes.slice(0, 6),
      },
      mempalace: {
        status: 'online',
        rooms: palaceOverview,
        totalEntries: palaceOverview.reduce((acc, r) => acc + r.count, 0),
      },
    });
  } catch (error: any) {
    console.error('🚨 [Memory Brain API Error]:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Memory Brain failure' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorized();

  try {
    const body = await req.json();
    const { action } = body;

    // Run DeepSeek full suite or single scenario
    if (action === 'run_benchmark') {
      const harness = new DeepSeekHarness();
      const report = await harness.runFullSuite();
      return NextResponse.json({ success: true, report });
    }

    // Store in MemPalace
    if (action === 'store_mempalace') {
      const { id, room, drawer, content, metadata } = body;
      if (!room || !content) {
        return NextResponse.json({ success: false, error: 'Missing room or content' }, { status: 400 });
      }
      mempalace.store({
        id: id || `mem-${Date.now()}`,
        room,
        drawer: drawer || 'general',
        content,
        metadata: metadata || {},
        timestamp: new Date().toISOString(),
      });
      return NextResponse.json({ success: true, stored: true });
    }

    // Both ECC branches below write, and the write is queued rather than
    // awaited by the model method: hydrate first so the write is applied to the
    // rows that exist, and flush before answering so the Worker cannot drop it.
    await eccMemory.hydrate();

    // Track price drop in ECC
    if (action === 'ecc_price_drop') {
      const { sierraCode, oldPrice, newPrice, source, ownerName } = body;
      const res = eccMemory.trackPriceReduction(
        sierraCode || 'SE-HYP-VLA-001',
        Number(oldPrice) || 35000000,
        Number(newPrice) || 32000000,
        source || 'Manual Drop',
        ownerName || 'Direct Owner'
      );
      await eccMemory.flush();
      return NextResponse.json({ success: true, result: res });
    }

    // Upsert entity profile in ECC
    if (action === 'upsert_entity') {
      const { entity } = body;
      if (!entity || !entity.id || !entity.type) {
        return NextResponse.json({ success: false, error: 'Missing entity id or type' }, { status: 400 });
      }
      const updated = eccMemory.upsertEntity(entity);
      await eccMemory.flush();
      return NextResponse.json({ success: true, entity: updated });
    }

    // Run valuation arbitrage analyzer
    if (action === 'evaluate_valuation') {
      const { property } = body;
      if (!property) {
        return NextResponse.json({ success: false, error: 'Missing property payload' }, { status: 400 });
      }
      const valuation = evaluatePropertyValuation(property);
      return NextResponse.json({ success: true, valuation });
    }

    // Write sanitized shared memory into One Big Brain
    if (action === 'unified_remember') {
      const { agentId, category, key, value, source, ttlSeconds, sessionId } = body;
      if (!agentId || !category || !key || !value || typeof value !== 'object' || Array.isArray(value)) {
        return NextResponse.json(
          { success: false, error: 'agentId, category, key, and object value are required' },
          { status: 400 }
        );
      }
      const result = await MemoryService.rememberUnified({
        agentId: String(agentId),
        category: String(category),
        key: String(key),
        value: value as Record<string, unknown>,
        source: typeof source === 'string' ? source : undefined,
        ttlSeconds: typeof ttlSeconds === 'number' && Number.isFinite(ttlSeconds) ? ttlSeconds : undefined,
        sessionId: typeof sessionId === 'string' ? sessionId : undefined,
      });
      if (!result.ok) {
        return NextResponse.json({ success: false, ...result }, { status: 400 });
      }
      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json({ success: false, error: 'Unrecognized action' }, { status: 400 });
  } catch (error: any) {
    console.error('🚨 [Memory Brain POST Error]:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Action failed' },
      { status: 500 }
    );
  }
}
