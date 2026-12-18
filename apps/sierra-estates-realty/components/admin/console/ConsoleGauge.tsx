'use client';

import type { CSSProperties } from 'react';

/**
 * THE INSTRUMENT GAUGE — a ring, not a bar.
 *
 * Owner direction 2026-12-18: his own diagnostic panel shows its percentage
 * figures as circular gauges, and that is a large part of why the screen reads
 * as an instrument rather than a dashboard. This is the ring: a track, an arc
 * that fills clockwise from the top, the figure in the middle.
 *
 * The colour is an instrument reading, not decoration: green when the reading is
 * healthy, gold when it needs watching, red when it is wrong, and the track
 * alone when there is no reading at all.
 */

export type GaugeTone = 'ok' | 'watch' | 'alert' | 'none';

export interface ConsoleGaugeProps {
  /** 0-100, or null when there is no reading. */
  value: number | null;
  /** Shown inside the ring; defaults to the value with a percent sign. */
  label?: string;
  tone?: GaugeTone;
  size?: number;
  stroke?: number;
  /** Caption under the figure inside the ring. */
  caption?: string;
}

const TONE_COLOUR: Record<GaugeTone, string> = {
  ok: '#20d060',
  watch: '#f8b028',
  alert: '#e0675f',
  none: 'rgba(99, 141, 215, 0.35)',
};

export default function ConsoleGauge({
  value,
  label,
  tone = 'ok',
  size = 76,
  stroke = 7,
  caption,
}: ConsoleGaugeProps) {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (pct / 100) * c;
  const colour = TONE_COLOUR[tone];
  const glowStyle: CSSProperties = { filter: `drop-shadow(0 0 6px ${colour})` };

  return (
    <span className="ch-gauge" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="rgba(99, 141, 215, 0.22)"
          strokeWidth={stroke}
        />
        {value != null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={colour}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${dash} ${c - dash}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={glowStyle}
          />
        )}
      </svg>
      <span className="ch-gauge-text">
        <b>{label ?? (value == null ? '—' : `${value}%`)}</b>
        {caption && <i>{caption}</i>}
      </span>
    </span>
  );
}
