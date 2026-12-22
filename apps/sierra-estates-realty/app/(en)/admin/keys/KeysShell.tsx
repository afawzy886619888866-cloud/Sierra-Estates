'use client';

/**
 * THE KEYS SCREEN (/admin/keys) - client shell.
 *
 * Three states, in this order:
 *   locked   - signed in, but the five-minute password proof is missing or
 *              expired. Nothing about the keys is on the page in this state.
 *   open     - the list of keys, their service, what they are for, who uses
 *              them and when they were last rotated. No values.
 *   denied   - the caller is not a superadmin (the API said 403).
 *
 * A value leaves the server only through POST /reveal, and it goes straight to
 * the clipboard: it is never kept in React state, never rendered, and never
 * written to the console.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, KeyRound, Lock, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  CcButton,
  CcCard,
  CcError,
  CcPageShell,
  CcPill,
  CcSpinner,
  mutateApi,
} from '@/components/admin/command-center/ui';

interface KeyRow {
  key_name: string;
  service: string;
  purpose: string;
  used_by: string[];
  environment: string;
  status: 'stored' | 'known_to_exist' | 'revoked';
  has_value: boolean;
  last_rotated_at: string | null;
  updated_at: string | null;
}

interface AuditRow {
  key_name: string;
  actor_email: string | null;
  action: string;
  created_at: string;
}

interface ListPayload {
  keys: KeyRow[];
  audit: AuditRow[];
  reauth_expires_at: string;
  reauth_ttl_seconds: number;
}

type Phase = 'loading' | 'locked' | 'open' | 'denied' | 'error';

const STATUS_LABEL: Record<KeyRow['status'], { text: string; tone: 'green' | 'amber' | 'neutral' }> = {
  stored: { text: 'مخزون', tone: 'green' },
  known_to_exist: { text: 'موجود بره، القيمة مش مخزنة', tone: 'amber' },
  revoked: { text: 'ملغي', tone: 'neutral' },
};

function fmtDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

async function writeToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea path
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export default function KeysShell() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [payload, setPayload] = useState<ListPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [revealing, setRevealing] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/keys', { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 403) {
        setPhase('denied');
        return;
      }
      if (res.status === 401) {
        setPayload(null);
        setPhase(body?.reauthRequired ? 'locked' : 'denied');
        return;
      }
      if (!res.ok) {
        setError(String(body?.error ?? `Request failed (${res.status})`));
        setPhase('error');
        return;
      }
      setPayload(body as unknown as ListPayload);
      setPhase('open');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unexpected error');
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, [load]);

  const reauth = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      const result = await mutateApi('/api/admin/keys/reauth', 'POST', { password });
      if (!result.ok) {
        setError(String(result.body?.error ?? 'Could not verify the password'));
        return;
      }
      setPassword('');
      setNotice('اتفتحت لمدة خمس دقايق. بعدها هيطلب الباسورد تاني.');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (keyName: string) => {
    setRevealing(keyName);
    setError(null);
    try {
      const res = await fetch('/api/admin/keys/reveal', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key_name: keyName }),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 401) {
        setPhase('locked');
        setNotice('الوقت خلص. اكتب الباسورد تاني.');
        return;
      }
      if (!res.ok) {
        setError(String(body?.error ?? 'Could not read the key'));
        return;
      }
      const value = typeof body.value === 'string' ? body.value : '';
      const ok = await writeToClipboard(value);
      if (!ok) {
        setError('المتصفح رفض النسخ. جرّب تاني.');
        return;
      }
      setCopied(keyName);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 4000);
      await load();
    } finally {
      setRevealing(null);
    }
  };

  const totals = useMemo(() => {
    const rows = payload?.keys ?? [];
    return {
      all: rows.length,
      stored: rows.filter((row) => row.has_value).length,
      missing: rows.filter((row) => !row.has_value).length,
    };
  }, [payload]);

  if (phase === 'loading') {
    return (
      <CcPageShell eyebrow="Security" title="المفاتيح">
        <CcCard className="p-8">
          <CcSpinner label="بيحمّل المفاتيح" />
        </CcCard>
      </CcPageShell>
    );
  }

  if (phase === 'denied') {
    return (
      <CcPageShell eyebrow="Security" title="المفاتيح">
        <CcCard className="p-8">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 text-[#ff5252]" aria-hidden />
            <div>
              <h2 className="text-lg font-semibold text-[#f8f8f8]">الصفحة دي للمالك بس</h2>
              <p className="mt-2 text-sm text-[#f5f3ec]/60">
                حسابك مش superadmin، فمفيش أي مفتاح بيوصلك. الحماية في السيرفر وفي قاعدة البيانات نفسها، مش في إخفاء اللينك.
              </p>
            </div>
          </div>
        </CcCard>
      </CcPageShell>
    );
  }

  if (phase === 'locked') {
    return (
      <CcPageShell eyebrow="Security" title="المفاتيح">
        <div className="mx-auto max-w-md">
          <CcCard className="p-6">
            <div className="mb-4 flex items-center gap-2 text-[#e3c37d]">
              <KeyRound className="h-5 w-5" aria-hidden />
              <span className="text-sm font-medium">مقفول</span>
            </div>
            <p className="mb-5 text-sm leading-relaxed text-[#f5f3ec]/70">
              انت داخل بالفعل، بس المفاتيح محتاجة الباسورد تاني. اكتبه، وهيفضل مفتوح خمس دقايق.
            </p>
            <form onSubmit={reauth} className="space-y-3">
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                placeholder="باسورد الحساب"
                aria-label="باسورد الحساب"
                className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2.5 text-sm text-[#f8f8f8] outline-none focus:border-[#e3c37d]/60"
              />
              {error && <p className="text-sm text-[#ff5252]">{error}</p>}
              <CcButton type="submit" variant="gold" loading={busy} className="w-full justify-center">
                افتح المفاتيح
              </CcButton>
            </form>
          </CcCard>
        </div>
      </CcPageShell>
    );
  }

  if (phase === 'error') {
    return (
      <CcPageShell eyebrow="Security" title="المفاتيح">
        <CcCard className="p-8">
          <CcError message={error ?? 'حصلت مشكلة'} onRetry={() => void load()} />
        </CcCard>
      </CcPageShell>
    );
  }

  return (
    <CcPageShell
      eyebrow="Security"
      title="المفاتيح"
      subtitle="كل مفتاح وAPI key في مكان واحد. القيمة نفسها متخزنة مشفرة في قاعدة البيانات، وبتوصلك بس لما تطلبها، وكل طلب بيتسجل باسمك."
      actions={
        <>
          <CcButton onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" aria-hidden /> تحديث
          </CcButton>
          <CcButton variant="gold" onClick={() => setShowAdd((value) => !value)}>
            <Plus className="h-4 w-4" aria-hidden /> مفتاح جديد
          </CcButton>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-[#f5f3ec]/60">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2ecc71]/30 bg-[#2ecc71]/10 px-3 py-1 text-[#2ecc71]">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> مفتوح لحد {payload ? new Date(payload.reauth_expires_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}
        </span>
        <span>{totals.all} مفتاح</span>
        <span>·</span>
        <span>{totals.stored} بقيمة مخزنة</span>
        <span>·</span>
        <span>{totals.missing} موجود بره القاعدة</span>
      </div>

      {notice && <p className="mb-4 rounded-lg border border-[#e3c37d]/30 bg-[#e3c37d]/10 px-3 py-2 text-sm text-[#e3c37d]">{notice}</p>}
      {error && <p className="mb-4 rounded-lg border border-[#ff5252]/30 bg-[#ff5252]/10 px-3 py-2 text-sm text-[#ff5252]">{error}</p>}

      {showAdd && <AddKeyForm onSaved={() => { setShowAdd(false); void load(); }} />}

      <CcCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/10 text-left text-[0.7rem] uppercase tracking-wider text-[#f5f3ec]/45">
                <th className="px-4 py-3 font-medium">الخدمة</th>
                <th className="px-4 py-3 font-medium">المفتاح</th>
                <th className="px-4 py-3 font-medium">بيستخدمه إيه</th>
                <th className="px-4 py-3 font-medium">مين بيستخدمه</th>
                <th className="px-4 py-3 font-medium">الحالة</th>
                <th className="px-4 py-3 font-medium">آخر تدوير</th>
                <th className="px-4 py-3 font-medium">نسخ</th>
              </tr>
            </thead>
            <tbody>
              {(payload?.keys ?? []).map((row) => (
                <tr key={row.key_name} className="border-b border-white/[0.06] align-top">
                  <td className="px-4 py-3 text-[#f8f8f8]">{row.service}</td>
                  <td className="px-4 py-3">
                    <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-xs text-[#e3c37d]">{row.key_name}</code>
                    <div className="mt-1 text-[0.7rem] text-[#f5f3ec]/40">{row.environment}</div>
                  </td>
                  <td className="max-w-[280px] px-4 py-3 text-[#f5f3ec]/70">{row.purpose}</td>
                  <td className="px-4 py-3 text-[0.75rem] text-[#f5f3ec]/60">
                    {row.used_by.length > 0 ? row.used_by.join(', ') : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <CcPill tone={STATUS_LABEL[row.status].tone}>{STATUS_LABEL[row.status].text}</CcPill>
                  </td>
                  <td className="px-4 py-3 text-[#f5f3ec]/60">{fmtDate(row.last_rotated_at)}</td>
                  <td className="px-4 py-3">
                    {row.has_value ? (
                      <CcButton
                        onClick={() => void reveal(row.key_name)}
                        loading={revealing === row.key_name}
                        aria-label={`نسخ ${row.key_name}`}
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden />
                        {copied === row.key_name ? 'اتنسخ' : 'نسخ'}
                      </CcButton>
                    ) : (
                      <span className="text-[0.7rem] text-[#f5f3ec]/35">مفيش قيمة مخزنة</span>
                    )}
                  </td>
                </tr>
              ))}
              {(payload?.keys ?? []).length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#f5f3ec]/50">
                    مفيش مفاتيح مسجلة لسه. اضغط «مفتاح جديد» وابدأ.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CcCard>

      <div className="mt-6 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <CcCard className="p-5">
          <h2 className="mb-1 text-sm font-semibold text-[#f8f8f8]">مين فتح إيه</h2>
          <p className="mb-4 text-xs text-[#f5f3ec]/50">آخر 25 عملية. كل نسخ بيتسجل قبل ما القيمة تطلع من السيرفر.</p>
          <ul className="space-y-2 text-xs">
            {(payload?.audit ?? []).map((row, index) => (
              <li key={`${row.key_name}-${row.created_at}-${index}`} className="flex items-center justify-between gap-3 border-b border-white/[0.05] pb-2">
                <span className="text-[#f5f3ec]/70">{row.actor_email ?? 'غير معروف'}</span>
                <code className="text-[#e3c37d]">{row.key_name}</code>
                <span className="text-[#f5f3ec]/45">{new Date(row.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
              </li>
            ))}
            {(payload?.audit ?? []).length === 0 && <li className="text-[#f5f3ec]/40">مفيش عمليات لسه.</li>}
          </ul>
        </CcCard>

        <CcCard className="p-5">
          <h2 className="mb-2 text-sm font-semibold text-[#f8f8f8]">إيه اللي متخزن فين</h2>
          <ul className="space-y-2 text-xs leading-relaxed text-[#f5f3ec]/60">
            <li>القيمة نفسها في Supabase Vault، مشفرة بمفتاح مش موجود في الكود ولا في الـAPI.</li>
            <li>الجدول اللي الصفحة بتقراه فيه الوصف والحالة بس، من غير أي قيمة.</li>
            <li>الحماية مفعّلة في قاعدة البيانات (RLS): admin وstaff وpartner بيشوفوا صفر صفوف.</li>
            <li>أي حد يفتح الصفحة لازم يكتب الباسورد تاني، ولو وقفت خمس دقايق بتتقفل.</li>
          </ul>
        </CcCard>
      </div>
    </CcPageShell>
  );
}

function AddKeyForm({ onSaved }: { onSaved: () => void }) {
  const [form, setForm] = useState({
    key_name: '',
    service: '',
    purpose: '',
    used_by: '',
    value: '',
    status: 'stored',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await mutateApi('/api/admin/keys', 'POST', {
        key_name: form.key_name.trim().toLowerCase(),
        service: form.service.trim(),
        purpose: form.purpose.trim(),
        used_by: form.used_by.split(',').map((entry) => entry.trim()).filter(Boolean),
        status: form.status,
        value: form.value || undefined,
      });
      if (!result.ok) {
        setError(String(result.body?.error ?? 'مقدرتش أحفظ'));
        return;
      }
      onSaved();
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-[#f8f8f8] outline-none focus:border-[#e3c37d]/60';

  return (
    <CcCard className="mb-4 p-5">
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        <label className="text-xs text-[#f5f3ec]/60">
          اسم المفتاح (a-z 0-9 _)
          <input className={field} value={form.key_name} onChange={(e) => setForm({ ...form, key_name: e.target.value })} required />
        </label>
        <label className="text-xs text-[#f5f3ec]/60">
          الخدمة
          <input className={field} value={form.service} onChange={(e) => setForm({ ...form, service: e.target.value })} required />
        </label>
        <label className="text-xs text-[#f5f3ec]/60 md:col-span-2">
          بيستخدمه إيه
          <input className={field} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} required />
        </label>
        <label className="text-xs text-[#f5f3ec]/60">
          مين بيستخدمه (فاصلة بين كل واحد)
          <input className={field} value={form.used_by} onChange={(e) => setForm({ ...form, used_by: e.target.value })} />
        </label>
        <label className="text-xs text-[#f5f3ec]/60">
          الحالة
          <select className={field} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="stored">مخزون (مع القيمة)</option>
            <option value="known_to_exist">موجود بره، القيمة مش مخزنة</option>
          </select>
        </label>
        <label className="text-xs text-[#f5f3ec]/60 md:col-span-2">
          القيمة {form.status === 'known_to_exist' ? '(مش مطلوبة)' : ''}
          <input
            className={field}
            type="password"
            autoComplete="off"
            value={form.value}
            onChange={(e) => setForm({ ...form, value: e.target.value })}
            required={form.status === 'stored'}
          />
        </label>
        {error && <p className="text-sm text-[#ff5252] md:col-span-2">{error}</p>}
        <div className="md:col-span-2">
          <CcButton type="submit" variant="gold" loading={busy}>
            احفظ
          </CcButton>
        </div>
      </form>
    </CcCard>
  );
}
