'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * THE CONSOLE HEADER BAND — one component, mounted on every admin page.
 *
 * Owner direction 2026-12-18: his own ITQANE PC Diagnostic application is the
 * shape and the colour he wants. Its top band carries the product name and
 * tagline on the left, a status pill in the centre and the language buttons on
 * the right, on a near-neutral dark that is deliberately not the navy of the
 * body — the band is hardware, the body is the instrument.
 *
 * It is one component on purpose. Four copies of a header drift apart within a
 * week; this one is mounted and the page supplies only its title and status.
 */

export interface ConsoleStatus {
  /** What the instrument is reporting, e.g. "System OK". */
  label: string;
  /** The line under it, e.g. "Last sync: 21:58". */
  detail?: string;
  tone?: 'ok' | 'warn';
  /** Called when the pill's refresh control is used. */
  onRefresh?: () => void;
  busy?: boolean;
}

export type ConsoleLang = 'en' | 'ar';

export interface ConsoleHeaderProps {
  /** Product name, left. */
  name?: string;
  /** The line under the product name. */
  tagline?: string;
  status?: ConsoleStatus;
  /** Current language, when the page keeps its own. */
  lang?: ConsoleLang;
  onLang?: (lang: ConsoleLang) => void;
  /** Extra controls for the right side, after the language group. */
  children?: React.ReactNode;
}

const LANGS: { id: ConsoleLang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'ar', label: 'العربية' },
];

export default function ConsoleHeader({
  name = 'SIERRA ESTATES',
  tagline = 'Analyse · Match · Close',
  status,
  lang,
  onLang,
  children,
}: ConsoleHeaderProps) {
  const [ownLang, setOwnLang] = useState<ConsoleLang>('en');

  useEffect(() => {
    const stored = window.localStorage.getItem('admin_lang');
    if (stored === 'ar' || stored === 'en') setOwnLang(stored);
  }, []);

  const activeLang = lang ?? ownLang;

  const choose = useCallback(
    (next: ConsoleLang) => {
      if (onLang) {
        onLang(next);
        return;
      }
      // No handler from the page: the console already reads this key on mount,
      // so writing it and reloading is the same contract the old topbar used.
      window.localStorage.setItem('admin_lang', next);
      window.location.reload();
    },
    [onLang],
  );

  return (
    <header className="ch-band">
      <div className="ch-brand">
        <span className="ch-mark" aria-hidden="true">SE</span>
        <span className="ch-brand-text">
          <span className="ch-name">{name}</span>
          <span className="ch-tagline">{tagline}</span>
        </span>
      </div>

      {status && (
        <div className={`ch-pill${status.tone === 'warn' ? ' is-warn' : ''}`}>
          <span className="ch-dot" aria-hidden="true" />
          <span className="ch-pill-text">
            <span className="ch-pill-label">{status.label}</span>
            {status.detail && <span className="ch-pill-detail">{status.detail}</span>}
          </span>
          {status.onRefresh && (
            <button
              type="button"
              className={`ch-refresh${status.busy ? ' is-busy' : ''}`}
              onClick={status.onRefresh}
              title="Refresh"
              aria-label="Refresh"
            >
              ⟳
            </button>
          )}
        </div>
      )}

      <div className="ch-right">
        <div className="ch-langs" role="group" aria-label="Language">
          {LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`ch-lang${activeLang === l.id ? ' is-on' : ''}`}
              onClick={() => choose(l.id)}
              aria-pressed={activeLang === l.id}
            >
              {l.label}
            </button>
          ))}
        </div>
        {children}
      </div>
    </header>
  );
}
