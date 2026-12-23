'use client';

import type { CSSProperties } from 'react';

import { useAdminApi } from '@/components/admin/command-center/ui';
import { gateReasonLabelsAr } from '@/lib/admin/gate-reasons';

interface QueueRow {
  id: string;
  code: string | null;
  title: string | null;
  compound: string | null;
  propertyType: string | null;
  dealType: string | null;
  price: number;
  areaSqm: number;
  missing: string[];
  /** The publish gate's own reason codes for this row; [] when it wrote none. */
  reasons: string[];
  sourceChannel: string | null;
  advertiser: string | null;
  createdAt: string | null;
}

interface QueueResponse {
  count: number;
  scanned: number;
  rule: string;
  rows: QueueRow[];
}

const money = (value: number) => (value ? `${Math.round(value).toLocaleString('en-US')} EGP` : '—');

/**
 * One reason, as a chip — in inline styles, not utility classes.
 *
 * 2026-12-23: the chips used to carry `mr-1 rounded border … px-1.5 py-0.5`
 * and none of it was in the built CSS. Measured in the live page: no `.mr-1`
 * rule exists in any stylesheet on this route, and a chip computes to
 * padding 0, border 0, radius 0 and black text. So the classes did nothing,
 * the chips had no margin, and adjacent reasons rendered as one word —
 * "صورةتليفون", "صورةتليفونمفيش مساحة مفيش تليفون مالك". Which rows looked
 * separated came down to where the bidi algorithm happened to break the text,
 * which is why it was inconsistent from row to row.
 *
 * Inline styles cannot be missing from a stylesheet, so the gap and the chip
 * are the same on every row, at every count, in both languages.
 * `marginInlineEnd` is direction-aware, so the gap sits on the correct side
 * whether the cell runs left-to-right or right-to-left.
 */
const chipStyle = (tone: 'queue' | 'gate'): CSSProperties => ({
  display: 'inline-block',
  marginInlineEnd: 6,
  marginBlockEnd: 2,
  padding: '1px 6px',
  borderRadius: 4,
  border: `1px solid ${tone === 'queue' ? 'rgba(251,191,36,0.35)' : 'rgba(251,113,133,0.35)'}`,
  background: tone === 'queue' ? 'rgba(251,191,36,0.10)' : 'rgba(251,113,133,0.10)',
  color: tone === 'queue' ? '#fcd34d' : '#fda4af',
  fontSize: '0.65rem',
  lineHeight: 1.7,
  whiteSpace: 'nowrap',
});

export default function NeedsMediaBoard() {
  const { data, loading, error } = useAdminApi<QueueResponse>('/api/admin/queue/needs-media');

  if (loading) return <p className="p-6 text-sm text-[#f5f3ec]/60">بيتحمّل…</p>;
  if (error) return <p className="p-6 text-sm text-red-300">{error}</p>;
  if (!data) return null;

  return (
    <div className="p-6">
      <h1 className="text-xl font-semibold text-[#f5f3ec]">ناقص صور وتليفون</h1>
      <p className="mt-1 text-sm text-[#f5f3ec]/60">
        {data.count} وحدة من {data.scanned} في المراجعة. القاعدة: {data.rule}. مش منشورة، ومش على الخريطة، ومش داخلة العدّ.
      </p>

      {data.count === 0 ? (
        <p className="mt-6 text-sm text-[#f5f3ec]/50">مفيش حاجة ناقصة دلوقتي.</p>
      ) : (
        <table className="mt-6 w-full text-left text-sm">
          <thead className="text-[0.7rem] uppercase tracking-wide text-[#f5f3ec]/40">
            <tr>
              <th className="py-2">الكود</th>
              <th className="py-2">الوحدة</th>
              <th className="py-2">الكومباوند</th>
              <th className="py-2">السعر</th>
              <th className="py-2">المساحة</th>
              <th className="py-2">الناقص</th>
              <th className="py-2">المصدر</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id} className="border-t border-white/5">
                <td className="cc-num py-2 text-[#f5f3ec]/70">{row.code ?? '—'}</td>
                <td className="py-2 text-[#f5f3ec]/90">{row.title ?? `${row.propertyType ?? 'وحدة'} · ${row.compound ?? ''}`}</td>
                <td className="py-2 text-[#f5f3ec]/70">{row.compound ?? '—'}</td>
                <td className="cc-num py-2 text-[#f5f3ec]/85">{money(row.price)}</td>
                <td className="cc-num py-2 text-[#f5f3ec]/70">{row.areaSqm ? `${row.areaSqm} م²` : '—'}</td>
                <td className="py-2">
                  {row.missing.map((item) => (
                    <span key={item} style={chipStyle('queue')}>
                      {item === 'photo' ? 'صورة' : 'تليفون'}
                    </span>
                  ))}
                  {/* The gate's own verdict, next to the queue's rule. Rendered
                      only when the database wrote codes: a released row, or one
                      judged before the codes existed, shows nothing at all
                      rather than an empty chip. */}
                  {gateReasonLabelsAr(row.reasons ?? []).map((label) => (
                    <span key={label} style={chipStyle('gate')}>
                      {label}
                    </span>
                  ))}
                </td>
                <td className="py-2 text-[0.7rem] text-[#f5f3ec]/50">
                  {row.sourceChannel ?? '—'}
                  {row.advertiser === 'advertisement' ? ' · إعلان' : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
