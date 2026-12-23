'use client';
/* cspell:disable */

/**
 * THE PC CONSOLE (/admin/pc)
 *
 * A command box, a Run button, the output underneath — the thing he pictured.
 * What actually happens: the line is checked against the allowlist on the
 * server, written into the work queue, and his PC pulls it, runs it, and posts
 * the exit code and output back. This component only ever talks to
 * /api/admin/pc; it cannot reach his machine, and neither can the site.
 *
 * The three states he needs to see without reading anything:
 *   · is his PC awake and polling? (online / offline, with the age of its last call)
 *   · is the runner taking work? (the switch)
 *   · what did the last command actually do? (exit code, stdout, stderr, why it failed)
 *
 * Counts are Western digits in both languages (house rule).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../design/tokens.css';
import './pc-console.css';

type Lang = 'ar' | 'en';

interface AllowItem {
  key: string;
  line: string;
  label: { en: string; ar: string };
  description: { en: string; ar: string };
  readOnly: boolean;
  timeoutSeconds: number;
}

interface JobRow {
  id: string;
  title: string;
  command: string | null;
  requested_by: string | null;
  status: string;
  stop_note: string | null;
  exit_code: number | null;
  duration_ms: number | null;
  claimed_at: string | null;
  finished_at: string | null;
  created_at: string;
  stdout: string | null;
  stderr: string | null;
  output_truncated: boolean | null;
}

interface Payload {
  success: boolean;
  switch: { enabled: boolean; note: string | null; updatedBy: string | null; updatedAt: string | null };
  runner: { online: boolean; ageSeconds: number | null; host: string | null; version: string | null };
  allowlist: AllowItem[];
  outputCap: number;
  jobs: JobRow[];
  error?: string;
}

/** One command he typed, and what came back. */
interface Block {
  localId: string;
  line: string;
  jobId: string | null;
  status: 'sending' | 'refused' | 'queued' | 'claimed' | 'done' | 'failed' | 'unknown';
  exitCode: number | null;
  stdout: string;
  stderr: string;
  note: string | null;
  durationMs: number | null;
  truncated: boolean;
}

const COPY = {
  ar: {
    title: 'كونسول الجهاز',
    sub: 'الأمر بيتحط في الطابور، والجهاز بينفذه ويرجّع النتيجة. مفيش بورت مفتوح على الجهاز، ومفيش حد بيخش من برّه.',
    placeholder: 'اكتب أمر… مثال: diag disk   (اكتب help تشوف المسموح)',
    run: 'تشغيل',
    help: 'المسموح',
    clear: 'تنضيف',
    online: 'الجهاز متصل',
    offline: 'الجهاز مش بيتكلم',
    age: 'آخر اتصال',
    switchOn: 'الرانر شغّال',
    switchOff: 'الرانر موقوف',
    stop: 'إيقاف الرانر',
    start: 'تشغيل الرانر',
    host: 'الجهاز',
    version: 'الإصدار',
    recent: 'آخر الأوامر',
    noJobs: 'مفيش أوامر لسه.',
    queued: 'في الطابور — الجهاز لسه ما خدهوش',
    claimed: 'بيتنفذ دلوقتي',
    done: 'خلص',
    failed: 'فشل',
    refused: 'مرفوض — مش في القائمة',
    stdout: 'المخرجات',
    stderr: 'الأخطاء',
    exit: 'كود الخروج',
    took: 'المدة',
    truncated: 'المخرجات اتقصّت عند الحد',
    allowedTitle: 'الأوامر المسموحة:',
    readOnly: 'قراءة فقط',
    who: 'اللي طلبه',
    when: 'الوقت',
    command: 'الأمر',
    duration: 'المدة',
    loadFailed: 'مش قادر أقرأ حالة الكونسول.',
    switchFailed: 'مش قادر أغير حالة الرانر.',
  },
  en: {
    title: 'PC console',
    sub: 'The command goes into the queue, his PC runs it and posts the result back. No port is open on the machine and nothing reaches in.',
    placeholder: 'Type a command… e.g. diag disk   (type help for the allowlist)',
    run: 'Run',
    help: 'Allowed',
    clear: 'Clear',
    online: 'PC online',
    offline: 'PC not polling',
    age: 'last seen',
    switchOn: 'Runner on',
    switchOff: 'Runner stopped',
    stop: 'Stop the runner',
    start: 'Start the runner',
    host: 'machine',
    version: 'version',
    recent: 'Recent commands',
    noJobs: 'No commands yet.',
    queued: 'Queued — the PC has not taken it yet',
    claimed: 'Running now',
    done: 'Done',
    failed: 'Failed',
    refused: 'Refused — not on the allowlist',
    stdout: 'stdout',
    stderr: 'stderr',
    exit: 'exit code',
    took: 'duration',
    truncated: 'output was cut at the cap',
    allowedTitle: 'Allowed commands:',
    readOnly: 'read-only',
    who: 'queued by',
    when: 'when',
    command: 'command',
    duration: 'duration',
    loadFailed: 'Could not read the console state.',
    switchFailed: 'Could not change the runner switch.',
  },
} as const;

function fmtAge(seconds: number | null, lang: Lang): string {
  if (seconds === null) return lang === 'ar' ? 'ولا مرة' : 'never';
  if (seconds < 60) return lang === 'ar' ? `${seconds} ثانية` : `${seconds}s`;
  const m = Math.round(seconds / 60);
  return lang === 'ar' ? `${m} دقيقة` : `${m}m`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // Fixed shape, Latin digits, no locale reordering: a column of times in a
  // right-to-left page must not read as two different dates.
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function PcConsole() {
  const [lang, setLang] = useState<Lang>('ar');
  const [data, setData] = useState<Payload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [line, setLine] = useState('');
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [historyAt, setHistoryAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [switchBusy, setSwitchBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const tailRef = useRef<HTMLDivElement>(null);

  const t = COPY[lang];

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/pc', { cache: 'no-store' });
      const json = (await res.json()) as Payload;
      if (!res.ok || !json.success) throw new Error(json.error || t.loadFailed);
      setData(json);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t.loadFailed);
    }
  }, [t.loadFailed]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 10_000);
    return () => clearInterval(id);
  }, [load]);

  // Follow one job while it is queued or running. Once it closes, stop.
  const watchJob = useCallback(
    async (localId: string, jobId: string) => {
      for (let i = 0; i < 1_200; i += 1) {
        await new Promise((r) => setTimeout(r, 1_500));
        try {
          const res = await fetch(`/api/admin/pc/${jobId}`, { cache: 'no-store' });
          const json = (await res.json()) as { success: boolean; job?: JobRow };
          const job = json.job;
          if (!job) continue;
          setBlocks((prev) =>
            prev.map((b) =>
              b.localId !== localId
                ? b
                : {
                    ...b,
                    status: (job.status as Block['status']) ?? b.status,
                    exitCode: job.exit_code,
                    stdout: job.stdout ?? '',
                    stderr: job.stderr ?? '',
                    note: job.stop_note,
                    durationMs: job.duration_ms,
                    truncated: Boolean(job.output_truncated),
                  },
            ),
          );
          if (job.status === 'done' || job.status === 'failed') {
            void load();
            return;
          }
        } catch {
          /* a dropped poll is not an error worth shouting about */
        }
      }
    },
    [load],
  );

  const run = useCallback(
    async (raw: string) => {
      const command = raw.trim();
      if (!command || busy) return;
      setHistory((h) => [command, ...h].slice(0, 50));
      setHistoryAt(null);

      if (/^(help|المسموح|\?)$/i.test(command)) {
        const lines = (data?.allowlist ?? []).map((a) => `  ${a.line.padEnd(18)} ${lang === 'ar' ? a.description.ar : a.description.en}`);
        setBlocks((prev) => [
          ...prev,
          {
            localId: `local-${Date.now()}`,
            line: command,
            jobId: null,
            status: 'done',
            exitCode: 0,
            stdout: `${t.allowedTitle}\n${lines.join('\n')}`,
            stderr: '',
            note: null,
            durationMs: null,
            truncated: false,
          },
        ]);
        setLine('');
        return;
      }
      if (/^(clear|تنضيف)$/i.test(command)) {
        setBlocks([]);
        setLine('');
        return;
      }

      const localId = `local-${Date.now()}`;
      setBlocks((prev) => [
        ...prev,
        { localId, line: command, jobId: null, status: 'sending', exitCode: null, stdout: '', stderr: '', note: null, durationMs: null, truncated: false },
      ]);
      setLine('');
      setBusy(true);
      try {
        const res = await fetch('/api/admin/pc', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'run', line: command }),
        });
        const json = (await res.json()) as { success: boolean; jobId?: string; error?: string; errorAr?: string; allowed?: string[] };
        if (!res.ok || !json.success) {
          const why = (lang === 'ar' ? json.errorAr : json.error) || json.error || t.refused;
          const allowed = json.allowed?.length ? `\n\n${t.allowedTitle}\n${json.allowed.map((l) => `  ${l}`).join('\n')}` : '';
          setBlocks((prev) =>
            prev.map((b) =>
              b.localId === localId ? { ...b, status: 'refused', note: why, stdout: `${why}${allowed}` } : b,
            ),
          );
          return;
        }
        setBlocks((prev) =>
          prev.map((b) => (b.localId === localId ? { ...b, jobId: json.jobId ?? null, status: 'queued' } : b)),
        );
        if (json.jobId) void watchJob(localId, json.jobId);
      } catch (err) {
        setBlocks((prev) =>
          prev.map((b) =>
            b.localId === localId
              ? { ...b, status: 'failed', note: err instanceof Error ? err.message : String(err) }
              : b,
          ),
        );
      } finally {
        setBusy(false);
        void load();
      }
    },
    [busy, data?.allowlist, lang, load, t.allowedTitle, t.refused, watchJob],
  );

  const toggleSwitch = useCallback(async () => {
    if (!data || switchBusy) return;
    setSwitchBusy(true);
    try {
      const res = await fetch('/api/admin/pc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: data.switch.enabled ? 'pause' : 'resume' }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error || t.switchFailed);
      await load();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t.switchFailed);
    } finally {
      setSwitchBusy(false);
    }
  }, [data, load, switchBusy, t.switchFailed]);

  useEffect(() => {
    tailRef.current?.scrollIntoView({ block: 'end' });
  }, [blocks.length, busy]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void run(line);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const next = historyAt === null ? 0 : Math.min(historyAt + 1, history.length - 1);
      if (history[next] !== undefined) {
        setHistoryAt(next);
        setLine(history[next]);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyAt === null) return;
      const next = historyAt - 1;
      if (next < 0) {
        setHistoryAt(null);
        setLine('');
      } else {
        setHistoryAt(next);
        setLine(history[next] ?? '');
      }
    }
  };

  const statusLabel = (status: string): string =>
    status === 'claimed'
      ? t.claimed
      : status === 'failed'
        ? t.failed
        : status === 'done'
          ? t.done
          : t.queued;

  const statusWord = (s: Block['status']): string =>
    s === 'queued'
      ? t.queued
      : s === 'claimed'
        ? t.claimed
        : s === 'done'
          ? t.done
          : s === 'failed'
            ? t.failed
            : s === 'refused'
              ? t.refused
              : s === 'sending'
                ? '…'
                : t.queued;

  return (
    <div className="pcc" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="pcc-head">
        <div>
          <h1>{t.title}</h1>
          <p className="pcc-sub">{t.sub}</p>
        </div>
        <div className="pcc-head-actions">
          <button type="button" className="pcc-ghost" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>
            {lang === 'ar' ? 'EN' : 'ع'}
          </button>
        </div>
      </header>

      <section className="pcc-status">
        <span className={`pcc-pill ${data?.runner.online ? 'is-ok' : 'is-bad'}`}>
          {data?.runner.online ? t.online : t.offline}
          {data ? ` · ${t.age} ${fmtAge(data.runner.ageSeconds, lang)}` : ''}
        </span>
        <span className={`pcc-pill ${data?.switch.enabled ? 'is-ok' : 'is-bad'}`}>
          {data?.switch.enabled ? t.switchOn : t.switchOff}
        </span>
        {data?.runner.host ? (
          <span className="pcc-meta">
            {t.host}: <bdi>{data.runner.host}</bdi>
            {data.runner.version ? ` · ${t.version} ${data.runner.version}` : ''}
          </span>
        ) : null}
        <button type="button" className={`pcc-switch ${data?.switch.enabled ? 'is-on' : 'is-off'}`} onClick={() => void toggleSwitch()} disabled={switchBusy || !data}>
          {data?.switch.enabled ? t.stop : t.start}
        </button>
      </section>

      {loadError ? <p className="pcc-error">{loadError}</p> : null}

      <section className="pcc-term" aria-live="polite">
        {blocks.length === 0 ? (
          <div className="pcc-term-empty">
            <code>help</code> · <code>diag disk</code> · <code>station stop</code>
          </div>
        ) : null}

        {blocks.map((b) => (
          <article key={b.localId} className={`pcc-block is-${b.status}`}>
            <div className="pcc-cmd">
              <span className="pcc-prompt">&gt;</span>
              <code>{b.line}</code>
              <span className={`pcc-state is-${b.status}`}>{statusWord(b.status)}</span>
            </div>
            {b.exitCode !== null ? (
              <div className="pcc-meta">
                {t.exit}: <bdi>{b.exitCode}</bdi>
                {b.durationMs !== null ? ` · ${t.took} ${(b.durationMs / 1000).toFixed(1)}s` : ''}
                {b.truncated ? ` · ${t.truncated}` : ''}
              </div>
            ) : null}
            {b.note ? (
              <div className={`pcc-note ${b.status === 'failed' || b.status === 'refused' ? 'is-bad' : 'is-ok'}`}>{b.note}</div>
            ) : null}
            {b.stdout ? (
              <div className="pcc-stream">
                <span className="pcc-stream-label">{t.stdout}</span>
                <pre>{b.stdout}</pre>
              </div>
            ) : null}
            {b.stderr ? (
              <div className="pcc-stream is-err">
                <span className="pcc-stream-label">{t.stderr}</span>
                <pre>{b.stderr}</pre>
              </div>
            ) : null}
          </article>
        ))}
        <div ref={tailRef} />
      </section>

      <form
        className="pcc-input"
        onSubmit={(e) => {
          e.preventDefault();
          void run(line);
        }}
      >
        <span className="pcc-prompt">&gt;</span>
        <input
          ref={inputRef}
          value={line}
          onChange={(e) => setLine(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t.placeholder}
          spellCheck={false}
          autoComplete="off"
          dir="ltr"
          aria-label={t.placeholder}
        />
        <button type="button" className="pcc-ghost" onClick={() => void run('help')}>
          {t.help}
        </button>
        <button type="button" className="pcc-ghost" onClick={() => setBlocks([])}>
          {t.clear}
        </button>
        <button type="submit" className="pcc-run" disabled={busy || !line.trim()}>
          {t.run}
        </button>
      </form>

      <section className="pcc-list">
        <h2>{t.recent}</h2>
        {!data || data.jobs.length === 0 ? (
          <p className="pcc-empty">{t.noJobs}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t.when}</th>
                <th>{t.command}</th>
                <th>{t.who}</th>
                <th>{t.exit}</th>
                <th>{t.duration}</th>
              </tr>
            </thead>
            <tbody>
              {data.jobs.map((j) => (
                <tr key={j.id} className={`is-${j.status}`}>
                  <td><bdi>{fmtTime(j.created_at)}</bdi></td>
                  <td>
                    <code>{j.title}</code>
                  </td>
                  <td>{j.requested_by ?? '—'}</td>
                  <td>
                    {j.exit_code === null ? (
                      <span className={`pcc-state is-${j.status}`}>{statusLabel(j.status)}</span>
                    ) : (
                      <bdi>{j.exit_code}</bdi>
                    )}
                  </td>
                  <td>{j.duration_ms !== null ? `${(j.duration_ms / 1000).toFixed(1)}s` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
