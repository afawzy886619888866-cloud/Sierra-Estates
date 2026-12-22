'use client';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * Sierra Estates — Bot Scripts (Layla / سكريبتات ليلى) · Admin editor
 * ───────────────────────────────────────────────────────────────────────────
 * The official Arabic WhatsApp outreach & auto-reply scripts, stored in
 * Supabase `bot_scripts` with the versioned seed fallback
 * (config/layla-scripts.seed.json). The WhatsApp router reads ACTIVE rows
 * here — edits go live within the router's 5-minute cache window.
 *
 * Sub-tabs:
 *   • Scripts   — grouped RTL editor: Save / Reset to Default / Copy /
 *                 Active-Inactive toggle / Add New Script / char count.
 *   • Opt-Out   — the strict do-not-contact registry (public.opt_out):
 *                 search, manual block (cancels pending follow-ups on all
 *                 lines) and manual unblock.
 * Content rules enforced server-side too: NO emojis, NO {placeholders} in
 * the opening message, exact opt-out word إلغاء preserved.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React, { useCallback, useEffect, useState } from 'react';

interface ScriptRow {
  id: string | null;
  key: string;
  category: string;
  title_ar: string;
  trigger_hint: string;
  body_ar: string;
  is_active: boolean;
  updated_at: string | null;
  seeded: boolean;
}

interface Grouped {
  category: string;
  scripts: ScriptRow[];
}

interface OptOutRecord {
  id: string;
  phone_normalized: string;
  raw_phone: string | null;
  trigger_message: string | null;
  source_line: string | null;
  created_at: string;
}

const CATEGORY_LABELS: Record<string, { en: string; ar: string }> = {
  outreach: { en: 'Outreach — Opening Messages', ar: 'الرسائل الافتتاحية' },
  intent_reply: { en: 'Intent Replies — Auto-Answer', ar: 'ردود النوايا — الرد الآلي' },
  followup: { en: 'Follow-ups', ar: 'المتابعات' },
  commission_and_terms: { en: 'Commission & Terms', ar: 'العمولة والشروط' },
  custom: { en: 'Custom Scripts', ar: 'سكريبتات مخصصة' },
};

export default function BotScriptsView({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const [subTab, setSubTab] = useState<'scripts' | 'optout'>('scripts');

  // ── Scripts state ──────────────────────────────────────────────────────────
  const [groups, setGroups] = useState<Grouped[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; message: string } | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newScript, setNewScript] = useState<{ key: string; category: string; title_ar: string; body_ar: string }>(
    { key: '', category: 'intent_reply', title_ar: '', body_ar: '' },
  );

  const loadScripts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/bot-scripts', { cache: 'no-store' });
      const json = (await res.json()) as { success?: boolean; grouped?: Grouped[]; error?: string };
      const loaded = Array.isArray(json.grouped) ? json.grouped : [];
      setGroups(loaded);
      setDrafts(Object.fromEntries(loaded.flatMap((g) => g.scripts.map((s) => [s.key, s.body_ar]))));
      if (json.error) setToast({ ok: false, message: json.error });
    } catch (err) {
      setToast({ ok: false, message: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  const saveScript = useCallback(async (row: ScriptRow) => {
    setBusyKey(row.key);
    setToast(null);
    try {
      const res = await fetch('/api/admin/bot-scripts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: row.key, body_ar: drafts[row.key] ?? row.body_ar }),
      });
      const json = (await res.json()) as { success?: boolean; message?: string; error?: string };
      setToast({ ok: Boolean(json.success), message: json.message || json.error || 'Unknown result' });
      if (json.success) await loadScripts();
    } catch (err) {
      setToast({ ok: false, message: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  }, [drafts, loadScripts]);

  const toggleActive = useCallback(async (row: ScriptRow) => {
    setBusyKey(row.key);
    setToast(null);
    try {
      const res = await fetch('/api/admin/bot-scripts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: row.key, is_active: !row.is_active }),
      });
      const json = (await res.json()) as { success?: boolean; message?: string; error?: string };
      setToast({ ok: Boolean(json.success), message: json.message || json.error || 'Unknown result' });
      if (json.success) await loadScripts();
    } catch (err) {
      setToast({ ok: false, message: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  }, [loadScripts]);

  const resetScript = useCallback(async (row: ScriptRow) => {
    setBusyKey(row.key);
    setToast(null);
    try {
      const res = await fetch('/api/admin/bot-scripts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset', key: row.key }),
      });
      const json = (await res.json()) as { success?: boolean; message?: string; error?: string };
      setToast({ ok: Boolean(json.success), message: json.message || json.error || 'Unknown result' });
      if (json.success) await loadScripts();
    } catch (err) {
      setToast({ ok: false, message: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  }, [loadScripts]);

  const addScript = useCallback(async () => {
    setBusyKey('add');
    setToast(null);
    try {
      const res = await fetch('/api/admin/bot-scripts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add', ...newScript }),
      });
      const json = (await res.json()) as { success?: boolean; message?: string; error?: string };
      setToast({ ok: Boolean(json.success), message: json.message || json.error || 'Unknown result' });
      if (json.success) {
        setShowAdd(false);
        setNewScript({ key: '', category: 'intent_reply', title_ar: '', body_ar: '' });
        await loadScripts();
      }
    } catch (err) {
      setToast({ ok: false, message: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  }, [newScript, loadScripts]);

  useEffect(() => { loadScripts(); }, [loadScripts]);

  // ── Opt-out state ──────────────────────────────────────────────────────────
  const [optOutRecords, setOptOutRecords] = useState<OptOutRecord[]>([]);
  const [optOutSearch, setOptOutSearch] = useState('');
  const [optOutLoading, setOptOutLoading] = useState(false);
  const [manualPhone, setManualPhone] = useState('');
  const [manualNote, setManualNote] = useState('');
  const [optOutBusy, setOptOutBusy] = useState(false);

  const loadOptOut = useCallback(async (search: string) => {
    setOptOutLoading(true);
    try {
      const params = new URLSearchParams({ limit: '200' });
      if (search.trim()) params.set('search', search.trim());
      const res = await fetch(`/api/admin/opt-out?${params.toString()}`, { cache: 'no-store' });
      const json = (await res.json()) as { success?: boolean; records?: OptOutRecord[] };
      setOptOutRecords(Array.isArray(json.records) ? json.records : []);
    } catch {
      setOptOutRecords([]);
    } finally {
      setOptOutLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'optout') void loadOptOut('');
  }, [subTab, loadOptOut]);

  const manualBlock = useCallback(async () => {
    if (!manualPhone.trim() || optOutBusy) return;
    setOptOutBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/admin/opt-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: manualPhone.trim(), trigger_message: manualNote.trim() || undefined, source_line: 'admin' }),
      });
      const json = (await res.json()) as { success?: boolean; message?: string; error?: string };
      setToast({ ok: Boolean(json.success), message: json.message || json.error || 'Unknown result' });
      if (json.success) {
        setManualPhone('');
        setManualNote('');
        await loadOptOut(optOutSearch);
      }
    } catch (err) {
      setToast({ ok: false, message: (err as Error).message });
    } finally {
      setOptOutBusy(false);
    }
  }, [manualPhone, manualNote, optOutBusy, optOutSearch, loadOptOut]);

  const unblock = useCallback(async (row: OptOutRecord) => {
    setOptOutBusy(true);
    setToast(null);
    try {
      const res = await fetch(`/api/admin/opt-out?id=${encodeURIComponent(row.id)}`, { method: 'DELETE' });
      const json = (await res.json()) as { success?: boolean; message?: string; error?: string };
      setToast({ ok: Boolean(json.success), message: json.message || json.error || 'Unknown result' });
      if (json.success) await loadOptOut(optOutSearch);
    } catch (err) {
      setToast({ ok: false, message: (err as Error).message });
    } finally {
      setOptOutBusy(false);
    }
  }, [optOutSearch, loadOptOut]);

  const searchOptOut = useCallback(() => { void loadOptOut(optOutSearch); }, [optOutSearch, loadOptOut]);

  return (
    <div className="space-y-6" data-testid="bot-scripts-view">
      {/* Header + sub-tabs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-slate-800 gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-white">
            {isAr ? 'سكريبتات ليلى · بوت الرسائل' : 'Bot Scripts (Layla)'}
          </h2>
          <p className="text-sm text-slate-400">
            {isAr
              ? 'نصوص الواتساب الرسمية مخزّنة في سوبابيس مع نسخة احتياطية من المستودع — بدون إيموجي وبدون متغيرات في الرسالة الافتتاحية، مع حماية إلغاء صارمة.'
              : 'Official Arabic scripts stored in Supabase with a repo seed fallback — no emojis, no placeholders in the opening message, and a strict opt-out guard.'}
          </p>
        </div>
        <div className="flex gap-1.5 bg-slate-900 border border-slate-800 rounded-lg p-1">
          {([
            { id: 'scripts', label: isAr ? 'السكريبتات' : 'Scripts' },
            { id: 'optout', label: isAr ? 'قائمة الإلغاء' : 'Opt-Out List' },
          ]).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as 'scripts' | 'optout')}
              aria-pressed={subTab === t.id}
              className={`px-3 py-1 text-xs rounded-md font-semibold transition-colors ${
                subTab === t.id ? 'bg-[#C8961A] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {toast && (
        <div
          role="status"
          className={`p-3 rounded-lg text-xs font-semibold border ${
            toast.ok
              ? 'bg-emerald-950/50 border-emerald-800/60 text-emerald-300'
              : 'bg-red-950/50 border-red-900/60 text-red-300'
          }`}
        >
          {toast.message}
        </div>
      )}

      {subTab === 'scripts' && (
        <div className="space-y-5">
          {/* Add New Script */}
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-500" dir="ltr">
              {isAr ? 'التعديلات تُطبق خلال 5 دقائق على كل الخطوط' : 'Edits go live on all 4 lines within the 5-minute router cache'}
            </span>
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              aria-expanded={showAdd}
              className="px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
            >
              {showAdd ? (isAr ? 'إغلاق' : 'Close') : (isAr ? '+ إضافة سكريبت جديد' : '+ Add New Script')}
            </button>
          </div>

          {showAdd && (
            <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-3" data-testid="add-script-form">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  value={newScript.key}
                  onChange={(e) => setNewScript((s) => ({ ...s, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') }))}
                  placeholder={isAr ? 'المعرف بالإنجليزية (my_new_script)' : 'key (my_new_script)'}
                  dir="ltr"
                  aria-label="Script key"
                  className="p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-100 font-mono focus:border-[#C8961A]/70 focus:outline-none"
                />
                <select
                  value={newScript.category}
                  onChange={(e) => setNewScript((s) => ({ ...s, category: e.target.value }))}
                  aria-label={isAr ? 'التصنيف' : 'Category'}
                  className="p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-100 focus:border-[#C8961A]/70 focus:outline-none"
                >
                  {Object.entries(CATEGORY_LABELS).filter(([k]) => k !== 'custom').map(([k, v]) => (
                    <option key={k} value={k}>{isAr ? v.ar : v.en}</option>
                  ))}
                </select>
                <input
                  value={newScript.title_ar}
                  onChange={(e) => setNewScript((s) => ({ ...s, title_ar: e.target.value }))}
                  placeholder={isAr ? 'العنوان بالعربية' : 'Arabic title'}
                  dir="rtl"
                  aria-label={isAr ? 'العنوان بالعربية' : 'Arabic title'}
                  className="p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-100 focus:border-[#C8961A]/70 focus:outline-none"
                />
              </div>
              <textarea
                value={newScript.body_ar}
                onChange={(e) => setNewScript((s) => ({ ...s, body_ar: e.target.value }))}
                rows={4}
                dir="rtl"
                aria-label={isAr ? 'نص السكريبت' : 'Script body'}
                placeholder={isAr ? 'نص الرسالة — بدون إيموجي' : 'Script body — no emojis'}
                className="w-full p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-sm text-slate-100 focus:border-[#C8961A]/70 focus:outline-none resize-y"
              />
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-500" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {newScript.body_ar.length} {isAr ? 'حرف' : 'chars'}
                </span>
                <button
                  type="button"
                  onClick={addScript}
                  disabled={optOutBusy || busyKey === 'add' || !newScript.key || newScript.body_ar.length < 5}
                  className="px-4 py-1.5 text-xs font-bold rounded-lg bg-[#C8961A] hover:bg-[#a87c15] text-white transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {busyKey === 'add' ? '⏳' : '✓'} {isAr ? 'إضافة وتفعيل' : 'Add & activate'}
                </button>
              </div>
            </div>
          )}

          {/* Grouped editors */}
          {loading ? (
            <div className="text-xs text-slate-500 py-8 text-center">{isAr ? 'جاري التحميل…' : 'Loading scripts…'}</div>
          ) : (
            groups.map((g) => (
              <div key={g.category} className="space-y-3" data-category={g.category}>
                <h3 className="text-sm font-bold text-[#E9C176] uppercase tracking-wider">
                  {isAr ? CATEGORY_LABELS[g.category]?.ar || g.category : CATEGORY_LABELS[g.category]?.en || g.category}
                </h3>
                {g.scripts.map((row) => (
                  <div key={row.key} className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2" data-script-key={row.key}>
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div>
                        <div className="font-bold text-sm text-white" dir="rtl" lang="ar">{row.title_ar || row.key}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5" dir="rtl" lang="ar">{row.trigger_hint}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono text-slate-500" dir="ltr">{row.key}</span>
                        <button
                          type="button"
                          onClick={() => toggleActive(row)}
                          disabled={busyKey === row.key}
                          aria-pressed={row.is_active}
                          aria-label={`${isAr ? 'تفعيل' : 'Activate'} ${row.key}`}
                          title={isAr ? (row.is_active ? 'نشط — انقر للتعطيل' : 'غير نشط — انقر للتفعيل') : (row.is_active ? 'Active — click to deactivate' : 'Inactive — click to activate')}
                          className={`px-2.5 py-1 text-[10px] font-bold rounded-full border transition-colors ${
                            row.is_active
                              ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-400'
                              : 'bg-slate-950/60 border-slate-700 text-slate-500'
                          }`}
                        >
                          {row.is_active ? (isAr ? '● نشط' : '● Active') : (isAr ? '○ موقوف' : '○ Inactive')}
                        </button>
                      </div>
                    </div>
                    <textarea
                      value={drafts[row.key] ?? row.body_ar}
                      onChange={(e) => setDrafts((d) => ({ ...d, [row.key]: e.target.value }))}
                      rows={Math.min(10, Math.max(3, Math.ceil((drafts[row.key] ?? row.body_ar).length / 90)))}
                      dir="rtl"
                      lang="ar"
                      aria-label={`${isAr ? 'نص' : 'Body of'} ${row.key}`}
                      className="w-full p-3 rounded-lg bg-slate-950/70 border border-slate-800 focus:border-[#C8961A]/70 focus:outline-none text-sm text-slate-100 leading-relaxed resize-y"
                    />
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] text-slate-500" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {(drafts[row.key] ?? row.body_ar).length} {isAr ? 'حرف' : 'chars'}
                        {row.id === null && (isAr ? ' · نسخة احتياطية (غير مخزنة بعد)' : ' · seed fallback (not stored yet)')}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void navigator.clipboard?.writeText(drafts[row.key] ?? row.body_ar)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors"
                          title={isAr ? 'نسخ النص' : 'Copy script'}
                        >
                          ⧉ {isAr ? 'نسخ' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => resetScript(row)}
                          disabled={busyKey === row.key || row.id === null}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          title={isAr ? 'استعادة النص الرسمي' : 'Reset to official default'}
                        >
                          ↺ {isAr ? 'استعادة الافتراضي' : 'Reset to Default'}
                        </button>
                        <button
                          type="button"
                          onClick={() => saveScript(row)}
                          disabled={busyKey === row.key || (drafts[row.key] ?? row.body_ar) === row.body_ar}
                          className="px-3 py-1 text-[11px] font-bold rounded-md bg-[#C8961A] hover:bg-[#a87c15] text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {busyKey === row.key ? '⏳' : '✓'} {isAr ? 'حفظ' : 'Save'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'optout' && (
        <div className="space-y-4" data-testid="opt-out-list">
          {/* Manual block */}
          <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-white">{isAr ? 'حظر يدوي — شامل لكل الخطوط والطوابير' : 'Manual block — applies to all lines & queues'}</h3>
            <div className="flex gap-2 flex-wrap">
              <input
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder={isAr ? '+2010xxxxxxxx أو 010xxxxxxxx' : '+2010xxxxxxxx or 010xxxxxxxx'}
                dir="ltr"
                aria-label={isAr ? 'رقم الهاتف' : 'Phone number'}
                className="flex-1 min-w-[220px] p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-100 font-mono focus:border-[#C8961A]/70 focus:outline-none"
              />
              <input
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                placeholder={isAr ? 'سبب (اختياري)' : 'Reason (optional)'}
                aria-label={isAr ? 'السبب' : 'Reason'}
                className="flex-1 min-w-[180px] p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-100 focus:border-[#C8961A]/70 focus:outline-none"
              />
              <button
                type="button"
                onClick={manualBlock}
                disabled={optOutBusy || !manualPhone.trim()}
                className="px-3 py-2 text-xs font-bold rounded-lg bg-[#E63946] hover:bg-[#c92f3a] text-white transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {optOutBusy ? '⏳' : '⛔'} {isAr ? 'حظر فوري' : 'Block now'}
              </button>
            </div>
          </div>

          {/* Search */}
          <div className="flex gap-2">
            <input
              value={optOutSearch}
              onChange={(e) => setOptOutSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') searchOptOut(); }}
              placeholder={isAr ? 'بحث برقم أو رسالة…' : 'Search by phone or trigger message…'}
              aria-label={isAr ? 'بحث في قائمة الإلغاء' : 'Search opt-out list'}
              className="flex-1 p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-100 focus:border-[#C8961A]/70 focus:outline-none"
            />
            <button
              type="button"
              onClick={searchOptOut}
              className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
            >
              {isAr ? 'بحث' : 'Search'}
            </button>
          </div>

          {/* Registry table */}
          {optOutLoading ? (
            <div className="text-xs text-slate-500 py-6 text-center">{isAr ? 'جاري التحميل…' : 'Loading…'}</div>
          ) : optOutRecords.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">
              {isAr ? 'قائمة الإلغاء فارغة — لا أرقام محظورة حتى الآن.' : 'The opt-out registry is empty — no blocked numbers yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-xs" data-testid="opt-out-table">
                <thead className="bg-slate-950/90 text-slate-400 uppercase text-[10px] font-mono">
                  <tr>
                    <th className="p-3 text-left">{isAr ? 'الرقم (المقيّد)' : 'Phone (canonical)'}</th>
                    <th className="p-3 text-left">{isAr ? 'رسالة الإلغاء' : 'Trigger message'}</th>
                    <th className="p-3 text-left">{isAr ? 'الخط' : 'Line'}</th>
                    <th className="p-3 text-left">{isAr ? 'التاريخ' : 'Date'}</th>
                    <th className="p-3 text-left">{isAr ? 'إجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {optOutRecords.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-900/50">
                      <td className="p-3 font-mono text-slate-200" dir="ltr">+{r.phone_normalized}</td>
                      <td className="p-3 text-slate-400 max-w-[260px] truncate" dir="rtl" lang="ar" title={r.trigger_message || ''}>
                        {r.trigger_message || '—'}
                      </td>
                      <td className="p-3 text-slate-400 font-mono" dir="ltr">{r.source_line || '—'}</td>
                      <td className="p-3 text-slate-500 font-mono" dir="ltr">{r.created_at ? new Date(r.created_at).toLocaleString() : '—'}</td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => unblock(r)}
                          disabled={optOutBusy}
                          className="px-2.5 py-1 text-[10px] font-bold rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors disabled:opacity-50"
                        >
                          {isAr ? 'إلغاء الحظر' : 'Unblock'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
