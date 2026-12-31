'use client';

/**
 * The focus screen itself: six rows, a countdown, a box, and the alarm.
 *
 * Three things it does that the old tasks page did not:
 *   1. It refreshes itself, so a task closed anywhere leaves the screen without
 *      a reload (he never reloads anything).
 *   2. It asks for notification permission once and then keeps a real OS
 *      notification on screen for anything late, repeating while it stays late
 *      and the app is open. The server-side sweep (lib/tasks/push-reminders.ts)
 *      covers the case where the app is closed.
 *   3. The box writes into public.followups through the same API the board and
 *      the bots use, so a task typed here is a task the rest of the system sees
 *      immediately — never a private list.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FocusData, FocusItem } from './types';

const POLL_MS = 30_000;
const TICK_MS = 10_000;
/** While the app is open, a late task re-notifies at most this often. */
const LOCAL_REPEAT_MS = 10 * 60_000;

type NotifyState = 'checking' | 'unsupported' | 'off' | 'on' | 'denied' | 'busy' | 'error';

interface PushStatus {
  devices: number;
  lastReceipt: { at: string | null; title: string | null } | null;
  lastSend: { at: string | null; kind: string | null; status: string | null; httpStatus: number | null } | null;
}

function minutesLabel(dueAt: string | null, now: number): { text: string; late: boolean } {
  if (!dueAt) return { text: 'من غير موعد', late: false };
  const due = Date.parse(dueAt);
  if (!Number.isFinite(due)) return { text: 'من غير موعد', late: false };
  const diff = due - now;
  const late = diff < 0;
  const abs = Math.abs(diff);
  const hours = Math.floor(abs / 3_600_000);
  const minutes = Math.floor((abs % 3_600_000) / 60_000);
  const span = hours >= 24 ? `${Math.floor(hours / 24)} يوم` : hours > 0 ? `${hours} س ${minutes} د` : `${minutes} د`;
  return { text: late ? `متأخر ${span}` : `باقي ${span}`, late };
}

export default function FocusScreen({ initial }: { initial: FocusData }) {
  const [data, setData] = useState<FocusData>(initial);
  const [now, setNow] = useState(() => Date.now());
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notify, setNotify] = useState<NotifyState>('checking');
  const [message, setMessage] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [installEvent, setInstallEvent] = useState<Event | null>(null);
  const registration = useRef<ServiceWorkerRegistration | null>(null);

  // "Did it arrive" is a different question from "did we send it", so the screen
  // asks the server for the receipt, not for a success flag.
  const loadPushStatus = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/push/status', { cache: 'no-store' });
      if (!response.ok) return;
      const body = (await response.json()) as PushStatus & { ok?: boolean };
      if (body && typeof body.devices === 'number') setPushStatus(body);
    } catch {
      // Silent: a status line is not worth an error banner over the task list.
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/focus', { cache: 'no-store' });
      if (!response.ok) return;
      const next = (await response.json()) as FocusData & { ok?: boolean };
      if (next && Array.isArray(next.items)) {
        setData({
          generatedAt: next.generatedAt ?? new Date().toISOString(),
          viewerName: next.viewerName ?? data.viewerName,
          items: next.items,
          counts: next.counts,
          boardTotal: next.boardTotal,
          note: next.note ?? null,
        });
      }
    } catch {
      // A failed refresh keeps the last true screen rather than blanking it.
    }
  }, [data.viewerName]);

  // Service worker: registered once, on this page only.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setNotify('unsupported');
      return;
    }
    let cancelled = false;
    navigator.serviceWorker
      .register('/admin/sw', { scope: '/admin/' })
      .then((reg) => {
        if (cancelled) return;
        registration.current = reg;
        const permission = typeof Notification === 'undefined' ? 'denied' : Notification.permission;
        setNotify(permission === 'granted' ? 'on' : permission === 'denied' ? 'denied' : 'off');
      })
      .catch(() => setNotify('error'));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void loadPushStatus();
    const poll = window.setInterval(refresh, POLL_MS);
    const tick = window.setInterval(() => setNow(Date.now()), TICK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh, loadPushStatus]);

  // The alarm that runs while the app is open. The closed-app case is the
  // server sweep; this one is immediate and does not wait for a cron fire.
  useEffect(() => {
    if (notify !== 'on' || !registration.current) return;
    for (const item of data.items) {
      const { late } = minutesLabel(item.dueAt, now);
      if (!late) continue;
      const key = `focus-notified-${item.id}`;
      const last = Number(window.localStorage.getItem(key) ?? '0');
      if (Number.isFinite(last) && now - last < LOCAL_REPEAT_MS) continue;
      window.localStorage.setItem(key, String(now));
      registration.current
        .showNotification(`⏰ ${item.title}`, {
          body: `${minutesLabel(item.dueAt, now).text} · مستني منك`,
          tag: `task-${item.id}`,
          requireInteraction: true,
          dir: 'rtl',
          lang: 'ar',
          icon: '/assets/logo-mark.png',
          data: { url: '/admin/focus', taskId: item.id },
        })
        .catch(() => undefined);
    }
  }, [data.items, now, notify]);

  useEffect(() => {
    const handler = (event: Event) => {
      const promptEvent = event as Event & { prompt?: () => Promise<unknown> };
      if (typeof promptEvent.prompt === 'function') {
        event.preventDefault();
        setInstallEvent(promptEvent);
      }
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const enableNotifications = useCallback(async () => {
    setNotify('busy');
    setMessage(null);
    try {
      if (typeof Notification === 'undefined') {
        setNotify('unsupported');
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setNotify(permission === 'denied' ? 'denied' : 'off');
        return;
      }
      const reg = registration.current ?? (await navigator.serviceWorker.ready);
      registration.current = reg;
      const keyResponse = await fetch('/api/admin/push/key', { cache: 'no-store' });
      const keyBody = (await keyResponse.json()) as { ok?: boolean; publicKey?: string; error?: string };
      if (!keyResponse.ok || !keyBody.publicKey) {
        setNotify('error');
        setMessage(keyBody.error ?? 'التنبيهات مش متظبطة على السيرفر لسه.');
        return;
      }
      const existing = await reg.pushManager.getSubscription();
      const subscription =
        existing ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBody.publicKey,
        }));
      const saved = await fetch('/api/admin/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      if (!saved.ok) {
        setNotify('error');
        setMessage('الإذن اتاخد بس الجهاز مش اتسجل. جرّب تاني.');
        return;
      }
      setNotify('on');
      setMessage('التنبيهات شغالة على الجهاز ده.');
      void loadPushStatus();
    } catch (error) {
      setNotify('error');
      setMessage(error instanceof Error ? error.message : 'حصلت مشكلة في تشغيل التنبيهات.');
    }
  }, []);

  const sendTest = useCallback(async () => {
    setBusy('test');
    setMessage(null);
    try {
      const response = await fetch('/api/admin/push/test', { method: 'POST' });
      const body = (await response.json()) as { ok?: boolean; sent?: number; error?: string };
      setMessage(body.ok ? 'اتبعت تنبيه تجربة.' : `التجربة فشلت: ${body.error ?? 'مفيش جهاز مسجل'}`);
      window.setTimeout(() => void loadPushStatus(), 4000);
    } catch {
      setMessage('التجربة فشلت.');
    } finally {
      setBusy(null);
    }
  }, []);

  const complete = useCallback(
    async (item: FocusItem) => {
      setBusy(item.id);
      try {
        const response = await fetch(`/api/admin/tasks/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'completed' }),
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          setMessage(body.error ?? 'مقدرتش أقفلها.');
          return;
        }
        setData((current) => ({ ...current, items: current.items.filter((row) => row.id !== item.id) }));
        void refresh();
      } catch {
        setMessage('مقدرتش أقفلها.');
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  const addTask = useCallback(async () => {
    const title = draft.trim();
    if (title.length < 2) return;
    setBusy('add');
    setMessage(null);
    try {
      const response = await fetch('/api/admin/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, type: 'other', priority: 'medium', source: 'manual' }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setMessage(body.error ?? 'مقدرتش أضيفها.');
        return;
      }
      setDraft('');
      await refresh();
    } catch {
      setMessage('مقدرتش أضيفها.');
    } finally {
      setBusy(null);
    }
  }, [draft, refresh]);

  const statusLine = useMemo(() => {
    if (data.note) return data.note;
    if (data.counts.total === 0) return 'مفيش حاجة مستنياك.';
    return `${data.counts.late} متأخر · ${data.counts.open} مفتوح · من ${data.boardTotal} على البورد`;
  }, [data]);

  return (
    <main className="focus-root" dir="rtl">
      <header className="focus-head">
        <div>
          <h1>مستني منك</h1>
          <p className="focus-sub">{statusLine}</p>
        </div>
        <div className="focus-actions">
          {installEvent && (
            <button
              type="button"
              className="focus-chip"
              onClick={() => {
                const prompt = (installEvent as Event & { prompt?: () => Promise<unknown> }).prompt;
                if (typeof prompt === 'function') void prompt.call(installEvent);
                setInstallEvent(null);
              }}
            >
              تثبيت التطبيق
            </button>
          )}
          {notify === 'on' ? (
            <button type="button" className="focus-chip on" onClick={sendTest} disabled={busy === 'test'}>
              {busy === 'test' ? 'بيتبعت…' : 'تنبيه تجربة'}
            </button>
          ) : notify === 'unsupported' ? (
            <span className="focus-chip muted">المتصفح ده مش بيدعم التنبيهات</span>
          ) : (
            <button
              type="button"
              className="focus-chip"
              onClick={enableNotifications}
              disabled={notify === 'busy' || notify === 'denied'}
            >
              {notify === 'denied' ? 'التنبيهات مرفوضة من المتصفح' : 'شغّل التنبيهات'}
            </button>
          )}
        </div>
      </header>

      {pushStatus && pushStatus.devices > 0 && (
        <p className="focus-delivery">
          {pushStatus.lastReceipt?.at
            ? `آخر تنبيه وصل الجهاز: ${new Date(pushStatus.lastReceipt.at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`
            : 'التنبيهات متسجلة على الجهاز، ومستني أول تأكيد وصول من المتصفح.'}
        </p>
      )}

      {message && <p className="focus-message">{message}</p>}

      <ul className="focus-list">
        {data.items.map((item) => {
          const when = minutesLabel(item.dueAt, now);
          return (
            <li key={item.id} className={when.late ? 'focus-row late' : 'focus-row'}>
              <div className="focus-row-main">
                <span className="focus-title">{item.title}</span>
                <span className={when.late ? 'focus-when late' : 'focus-when'}>{when.text}</span>
              </div>
              <div className="focus-row-side">
                <span className="focus-owner">{item.onMe ? 'عليك' : item.assigneeName || 'على حد تاني'}</span>
                <button type="button" onClick={() => complete(item)} disabled={busy === item.id}>
                  {busy === item.id ? '…' : 'تم'}
                </button>
              </div>
            </li>
          );
        })}
        {data.items.length === 0 && <li className="focus-empty">مفيش حاجة مستنياك دلوقتي. لو افتكرت حاجة اكتبها تحت.</li>}
      </ul>

      <div className="focus-add">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void addTask();
          }}
          placeholder="اكتب حاجة عايز تفتكرها…"
          aria-label="مهمة جديدة"
        />
        <button type="button" onClick={addTask} disabled={busy === 'add' || draft.trim().length < 2}>
          {busy === 'add' ? '…' : 'ضيف'}
        </button>
      </div>

      <footer className="focus-foot">
        <a href="/admin/office">كل المهام</a>
        <span>آخر تحديث {new Date(data.generatedAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
      </footer>
    </main>
  );
}
