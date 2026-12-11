'use client';
/**
 * Inventory AI Command — مركز الذكاء الاصطناعي للمخزون
 * ─────────────────────────────────────────────────────
 * The owner-directive 2026-12-04 admin command-center additions:
 *   1. «Ask Inventory AI» — instant hybrid RAG search bar
 *      (POST /api/admin/inventory-ai → match_properties_hybrid, migration 061).
 *   2. Harness Success/Failure KPIs (GET ?section=kpis — harness_learnings
 *      + automation_runs).
 *   3. Daily Client Matches queue (GET ?section=matches — client_matches).
 *
 * The unified Master Inventory & Owners table lives in the Owners &
 * Inventory Console (owners_dm) — this view is its AI counterpart.
 */
import React, { useState, useEffect, useCallback } from 'react';

interface MatchResult {
  id: string;
  unitCode: string | null;
  title: string | null;
  compound: string | null;
  locationArea: string | null;
  propertyType: string | null;
  dealType: string | null;
  price: number;
  currency: string;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqm: number;
  finishing: string | null;
  ownerType: string | null;
  tag: string | null;
  ownerName: string | null;
  ownerPhone: string | null;
  photos: string[];
  updatedAt: string | null;
  scores: { semantic: number; fts: number; ownerBoost: number; rank: number };
}

interface SearchState {
  ok?: boolean;
  mode?: 'hybrid' | 'fts-only';
  latencyMs?: number;
  budgetMs?: number;
  parsed?: Record<string, unknown>;
  excludedCount?: number;
  count?: number;
  matches?: MatchResult[];
  error?: string;
  reason?: string;
  hint?: string;
}

interface KpiState {
  ok?: boolean;
  learnings?: { kind: string; source: string | null; summary: string | null; created_at: string }[];
  automation?: { job: string; total: number; success: number; failed: number; successRate: number | null }[];
  error?: string;
}

interface QueueState {
  ok?: boolean;
  matches?: {
    id: string;
    client_key: string;
    score: number | null;
    reason: string | null;
    status: string;
    created_at: string;
    listings: {
      code?: string | null; compound?: string | null; property_type?: string | null;
      deal_type?: string | null; price?: number | null; area_sqm?: number | null;
      bedrooms?: number | null; img?: string | null; owner_type?: string | null;
    } | null;
  }[];
  counts?: Record<string, number>;
  total?: number;
  error?: string;
}

const PAGE_WRAP: React.CSSProperties = {
  padding: '24px',
  fontFamily: 'inherit',
  color: '#e5e7eb',
  maxWidth: '1200px',
  margin: '0 auto',
};
const CARD: React.CSSProperties = {
  background: '#111827',
  border: '1px solid #1f2937',
  borderRadius: '14px',
  padding: '18px 20px',
  marginBottom: '18px',
};
const BTN: React.CSSProperties = {
  background: '#4f46e5',
  color: 'white',
  border: 'none',
  borderRadius: '8px',
  padding: '10px 18px',
  cursor: 'pointer',
  fontWeight: 600,
  fontSize: '14px',
};
const BTN_GHOST: React.CSSProperties = { ...BTN, background: '#1f2937' };
const INPUT: React.CSSProperties = {
  flex: 1,
  background: '#0b1220',
  color: '#e5e7eb',
  border: '1px solid #374151',
  borderRadius: '8px',
  padding: '10px 12px',
  fontSize: '14px',
};
const TH: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', color: '#9ca3af', fontSize: '12px', borderBottom: '1px solid #1f2937' };
const TD: React.CSSProperties = { padding: '8px 10px', fontSize: '13px', borderBottom: '1px solid #111827' };
const CHIP: React.CSSProperties = {
  display: 'inline-block',
  borderRadius: '999px',
  padding: '2px 10px',
  fontSize: '11px',
  fontWeight: 600,
  background: '#1f2937',
  color: '#9ca3af',
  margin: '0 4px 4px 0',
};

const formatPrice = (price: number): string =>
  price >= 1_000_000 ? `${(price / 1_000_000).toFixed(2)}M` : price.toLocaleString();

export default function InventoryAISearchView({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [tab, setTab] = useState<'search' | 'kpis' | 'queue'>('search');

  // ── Ask Inventory AI ────────────────────────────────────────────────────
  const [query, setQuery] = useState('');
  const [clientKey, setClientKey] = useState('');
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState<SearchState | null>(null);

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearch(null);
    try {
      const res = await fetch('/api/admin/inventory-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ query: q, limit: 20, ...(clientKey.trim() ? { clientKey: clientKey.trim() } : {}) }),
      });
      setSearch(await res.json().catch(() => ({})));
    } catch (err) {
      setSearch({ error: 'network_error', reason: String(err) });
    } finally {
      setSearching(false);
    }
  }, [query, clientKey]);

  // ── Harness KPIs ────────────────────────────────────────────────────────
  const [kpis, setKpis] = useState<KpiState | null>(null);
  const [loadingKpis, setLoadingKpis] = useState(false);
  const loadKpis = useCallback(async () => {
    setLoadingKpis(true);
    try {
      const res = await fetch('/api/admin/inventory-ai?section=kpis', { credentials: 'same-origin' });
      setKpis(await res.json().catch(() => ({})));
    } catch {
      setKpis({ error: 'network_error' });
    } finally {
      setLoadingKpis(false);
    }
  }, []);

  // ── Daily matches queue ─────────────────────────────────────────────────
  const [queue, setQueue] = useState<QueueState | null>(null);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const loadQueue = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const res = await fetch('/api/admin/inventory-ai?section=matches', { credentials: 'same-origin' });
      setQueue(await res.json().catch(() => ({})));
    } catch {
      setQueue({ error: 'network_error' });
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'kpis' && !kpis) void loadKpis();
    if (tab === 'queue' && !queue) void loadQueue();
  }, [tab, kpis, queue, loadKpis, loadQueue]);

  const TABS: { key: 'search' | 'kpis' | 'queue'; label: string; icon: string }[] = [
    { key: 'search', label: t('Ask Inventory AI', 'اسأل مخزون الذكاء الاصطناعي'), icon: '🤖' },
    { key: 'kpis', label: t('Harness KPIs', 'مؤشرات الأداء'), icon: '📊' },
    { key: 'queue', label: t('Daily Client Matches', 'مطابقات العملاء اليومية'), icon: '📬' },
  ];

  return (
    <div style={PAGE_WRAP} dir={isAr ? 'rtl' : 'ltr'}>
      <h2 style={{ fontSize: '20px', fontWeight: 700, marginBottom: '4px' }}>
        {t('Inventory AI Command', 'مركز الذكاء الاصطناعي للمخزون')}
      </h2>
      <p style={{ color: '#9ca3af', fontSize: '13px', marginBottom: '16px' }}>
        {t(
          'Hybrid RAG search (vector + full-text + owner priority) over the live inventory — sub-second.',
          'بحث هجين (متجه + نصي كامل + أولوية المالك) على المخزون الحي — أقل من ثانية.',
        )}
      </p>

      <div style={{ display: 'flex', gap: '8px', marginBottom: '18px', flexWrap: 'wrap' }}>
        {TABS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            style={tab === entry.key ? BTN : BTN_GHOST}
            onClick={() => setTab(entry.key)}
          >
            {entry.icon} {entry.label}
          </button>
        ))}
      </div>

      {tab === 'search' && (
        <div style={CARD}>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' }}>
            <input
              style={INPUT}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runSearch();
              }}
              placeholder={t(
                'e.g. شقة 150م في التجمع الخامس ميزانية 3 مليون',
                'مثال: شقة 150م في ميفيدا ميزانية 3 مليون',
              )}
              dir="auto"
            />
            <button type="button" style={BTN} disabled={searching || !query.trim()} onClick={() => void runSearch()}>
              {searching ? t('Searching…', 'جاري البحث…') : t('Search', 'ابحث')}
            </button>
          </div>
          <input
            style={{ ...INPUT, fontSize: '12px', padding: '8px 10px' }}
            value={clientKey}
            onChange={(e) => setClientKey(e.target.value)}
            placeholder={t(
              'Client key (optional — never repeats units this client rejected)',
              'مفتاح العميل (اختياري — لا يكرر الوحدات التي رفضها العميل)',
            )}
            dir="auto"
          />

          {search && (
            <div style={{ marginTop: '16px' }}>
              {search.error ? (
                <div style={{ color: '#f87171', fontSize: '13px' }}>
                  {search.error}
                  {search.reason ? ` — ${search.reason}` : ''}
                  {search.hint ? (
                    <div style={{ color: '#fbbf24', marginTop: '4px' }}>{search.hint}</div>
                  ) : null}
                </div>
              ) : (
                <>
                  <div style={{ marginBottom: '10px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={CHIP}>
                      {search.mode === 'hybrid' ? '⚡ hybrid (Gemini + FTS)' : '📄 FTS-only (no Gemini key)'}
                    </span>
                    <span style={{ ...CHIP, color: (search.latencyMs ?? 0) <= (search.budgetMs ?? 800) ? '#34d399' : '#fbbf24' }}>
                      {search.latencyMs}ms / {search.budgetMs}ms
                    </span>
                    <span style={CHIP}>{t('results', 'نتيجة')}: {search.count ?? 0}</span>
                    {search.excludedCount ? (
                      <span style={CHIP}>{t('excluded (memory)', 'مستبعد (الذاكرة)')}: {search.excludedCount}</span>
                    ) : null}
                    {search.parsed?.compounds ? (
                      <span style={{ ...CHIP, color: '#a5b4fc' }}>
                        {t('compounds', 'كومباوندات')}: {(search.parsed.compounds as string[]).join(' · ')}
                      </span>
                    ) : null}
                  </div>

                  {(!search.matches || search.matches.length === 0) && (
                    <div style={{ color: '#9ca3af', fontSize: '13px' }}>
                      {t('No matches — try widening the budget or removing filters.', 'لا توجد نتائج — جرب توسيع الميزانية أو إزالة الفلاتر.')}
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }}>
                    {(search.matches ?? []).map((m) => (
                      <div key={m.id} style={{ background: '#0b1220', border: '1px solid #1f2937', borderRadius: '10px', overflow: 'hidden' }}>
                        {m.photos && m.photos.length > 0 ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={m.photos[0]} alt={m.compound ?? ''} style={{ width: '100%', height: '140px', objectFit: 'cover' }} />
                        ) : (
                          <div style={{ height: '140px', background: '#111827', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#374151', fontSize: '12px' }}>
                            {t('no photo', 'بدون صورة')}
                          </div>
                        )}
                        <div style={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '6px', marginBottom: '4px' }}>
                            <strong style={{ fontSize: '13px' }}>{m.compound ?? m.title ?? '—'}</strong>
                            <span style={{ color: '#34d399', fontWeight: 700, fontSize: '13px', whiteSpace: 'nowrap' }}>
                              {formatPrice(m.price)} {m.currency}
                            </span>
                          </div>
                          <div style={{ color: '#9ca3af', fontSize: '12px', marginBottom: '6px' }}>
                            {m.propertyType ?? '—'} · {m.areaSqm}m² · {m.bedrooms ?? '—'}B · {m.dealType ?? '—'}
                            {m.finishing ? ` · ${m.finishing}` : ''}
                          </div>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            {m.ownerType?.toLowerCase().includes('owner') ? (
                              <span style={{ ...CHIP, background: '#064e3b', color: '#6ee7b7' }}>👤 {t('Direct Owner', 'مالك مباشر')}</span>
                            ) : null}
                            <span style={CHIP}>rank {m.scores.rank.toFixed(3)}</span>
                            {search.mode === 'hybrid' ? <span style={CHIP}>sem {m.scores.semantic.toFixed(2)}</span> : null}
                            <span style={CHIP}>fts {m.scores.fts.toFixed(2)}</span>
                          </div>
                          {m.ownerPhone ? (
                            <div style={{ color: '#6b7280', fontSize: '11px', marginTop: '6px', direction: 'ltr', textAlign: isAr ? 'right' : 'left' }}>
                              {m.ownerName ? `${m.ownerName} · ` : ''}{m.ownerPhone}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'kpis' && (
        <div style={CARD}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <strong>{t('Harness Success / Failure KPIs', 'مؤشرات نجاح وفشل الحصاد')}</strong>
            <button type="button" style={BTN_GHOST} onClick={() => void loadKpis()} disabled={loadingKpis}>
              {loadingKpis ? t('Loading…', 'تحميل…') : t('Refresh', 'تحديث')}
            </button>
          </div>
          {kpis?.error ? (
            <div style={{ color: '#f87171', fontSize: '13px' }}>{kpis.error}</div>
          ) : (
            <>
              <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '16px' }}>
                <thead>
                  <tr>
                    <th style={TH}>{t('Job', 'المهمة')}</th>
                    <th style={TH}>{t('Runs', 'تشغيلات')}</th>
                    <th style={TH}>{t('Success', 'نجاح')}</th>
                    <th style={TH}>{t('Failed', 'فشل')}</th>
                    <th style={TH}>{t('Success %', 'نسبة النجاح')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(kpis?.automation ?? []).map((row) => (
                    <tr key={row.job}>
                      <td style={TD}>{row.job}</td>
                      <td style={TD}>{row.total}</td>
                      <td style={{ ...TD, color: '#34d399' }}>{row.success}</td>
                      <td style={{ ...TD, color: row.failed > 0 ? '#f87171' : '#6b7280' }}>{row.failed}</td>
                      <td style={TD}>{row.successRate ?? '—'}{row.successRate !== null ? '%' : ''}</td>
                    </tr>
                  ))}
                  {(kpis?.automation ?? []).length === 0 && (
                    <tr>
                      <td style={TD} colSpan={5}>{t('No automation runs recorded yet.', 'لا توجد تشغيلات مسجلة بعد.')}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <div style={{ fontSize: '12px', color: '#9ca3af', marginBottom: '8px' }}>
                {t('Harness learnings (batch evaluations, gaps, rules)', 'تعلمات الحصاد (تقييمات الدفعات، الفجوات، القواعد)')}
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={TH}>Kind</th>
                    <th style={TH}>{t('Source', 'المصدر')}</th>
                    <th style={TH}>{t('Summary', 'ملخص')}</th>
                    <th style={TH}>{t('When', 'التاريخ')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(kpis?.learnings ?? []).map((row, i) => (
                    <tr key={row.created_at + String(i)}>
                      <td style={TD}>{row.kind}</td>
                      <td style={TD}>{row.source ?? '—'}</td>
                      <td style={TD}>{row.summary ?? '—'}</td>
                      <td style={TD}>{row.created_at?.slice(0, 16).replace('T', ' ') ?? '—'}</td>
                    </tr>
                  ))}
                  {(kpis?.learnings ?? []).length === 0 && (
                    <tr>
                      <td style={TD} colSpan={4}>
                        {t(
                          'No learnings yet — run engines/harness_memory (evaluator --regen) after the first outreach batches.',
                          'لا توجد تعلمات بعد — شغّل engines/harness_memory بعد أول دفعات التواصل.',
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}

      {tab === 'queue' && (
        <div style={CARD}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <strong>{t('Daily Client Matches Queue', 'قائمة المطابقات اليومية للعملاء')}</strong>
            <button type="button" style={BTN_GHOST} onClick={() => void loadQueue()} disabled={loadingQueue}>
              {loadingQueue ? t('Loading…', 'تحميل…') : t('Refresh', 'تحديث')}
            </button>
          </div>
          {queue?.error ? (
            <div style={{ color: '#f87171', fontSize: '13px' }}>{queue.error}</div>
          ) : (
            <>
              <div style={{ marginBottom: '10px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {Object.entries(queue?.counts ?? {}).map(([status, count]) => (
                  <span key={status} style={{ ...CHIP, color: status === 'queued' ? '#a5b4fc' : status === 'saved' ? '#34d399' : '#9ca3af' }}>
                    {status}: {count}
                  </span>
                ))}
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={TH}>{t('Unit', 'الوحدة')}</th>
                    <th style={TH}>{t('Compound', 'الكومباوند')}</th>
                    <th style={TH}>{t('Price', 'السعر')}</th>
                    <th style={TH}>{t('Score', 'النتيجة')}</th>
                    <th style={TH}>{t('Status', 'الحالة')}</th>
                    <th style={TH}>{t('Queued', 'أضيفت')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(queue?.matches ?? []).map((row) => (
                    <tr key={row.id}>
                      <td style={TD}>{row.listings?.code ?? '—'}</td>
                      <td style={TD}>
                        {row.listings?.compound ?? '—'}
                        {row.listings?.owner_type?.toLowerCase().includes('owner') ? ' 👤' : ''}
                      </td>
                      <td style={TD}>{row.listings?.price ? formatPrice(Number(row.listings.price)) : '—'}</td>
                      <td style={TD}>{row.score ?? '—'}</td>
                      <td style={TD}>{row.status}</td>
                      <td style={TD}>{row.created_at?.slice(0, 16).replace('T', ' ') ?? '—'}</td>
                    </tr>
                  ))}
                  {(queue?.matches ?? []).length === 0 && (
                    <tr>
                      <td style={TD} colSpan={6}>
                        {t(
                          'Queue empty — the client-matches cron (morning window) fills it daily.',
                          'القائمة فارغة — مهمة المطابقة اليومية (نافذة الصباح) تملؤها كل يوم.',
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}
    </div>
  );
}
