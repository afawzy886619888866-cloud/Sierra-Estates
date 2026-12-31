'use client';

/**
 * Sierra Estates — Multi-Line WhatsApp Sender Center
 *
 * Treats each of the 5 SIM lines like an employee desk with coordinated
 * assignment:
 *   - Single line ("send first 40 via line-1")
 *   - Multi-line team split ("split across selected safe 010 lines")
 *   - Command bar ("line-1 40", "owners 30", "all 50", "خط 1 40", "الملاك 30")
 *
 * Recipient intake:
 *   - Paste numbers (one per line or tab/comma-separated straight from Excel)
 *   - Upload .csv / .tsv / .txt (parsed client-side via papaparse — zero Worker bloat)
 *   - Canonical Egyptian phone normalization via normalizeEgyptianPhone()
 *
 * Dispatch:
 *   - Instant send -> POST /api/admin/whatsapp/direct-send (max 60, returns per-line counts)
 *   - Paced queue  -> POST /api/admin/whatsapp/schedule (assigns preferredSession per job)
 *
 * Safety invariants:
 *   - VIP (line-4 / SiteConfig.contact.whatsappE164) & Clients 011 (line-3 / the same line) are NEVER
 *     auto-selected by "Safe 010 Pool" or "owners" commands. Manual selection warns visibly.
 *   - Zero fabricated data: all stats and dispatch counts come from live API responses.
 */

import React, { useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import { getLineRole, type WhatsAppLineRole } from '../../../../lib/openwa-config';
import { normalizeEgyptianPhone } from '../../../../lib/utils/phone';
import { SiteConfig } from '@/lib/config';

export interface SenderLine {
  id: string;
  name: string;
  status: string;
  phone?: string | null;
  pushName?: string | null;
  sentCountToday?: number;
  hasQr?: boolean;
  role?: WhatsAppLineRole;
}

interface ParsedRecipient {
  phone: string; // E.164 +20XXXXXXXXXX
  name?: string;
  compound?: string;
  code?: string;
}

interface ScriptOption {
  key: string;
  title_ar: string;
  category: string;
  body_ar: string;
  is_active: boolean;
}

interface Props {
  lines: SenderLine[];
  scripts?: ScriptOption[];
  isAr: boolean;
  onPair: (lineId: string) => void;
  onNotify: (msg: string, kind?: 'ok' | 'bad' | 'info') => void;
  onDispatched?: () => void;
}

interface DispatchSummary {
  kind: 'instant' | 'queue';
  sent?: number;
  failed?: number;
  queued?: number;
  skippedOptOut?: number;
  truncated?: boolean;
  bySession?: Record<string, { sent?: number; failed?: number } | number>;
  error?: string;
}

const isReady = (st?: string) => {
  const s = String(st || '').toLowerCase();
  return s === 'ready' || s === 'connected';
};

const fmtPhone = (p?: string | null) => {
  if (!p) return '—';
  const d = String(p).replace(/\D/g, '');
  return d ? `+${d}` : String(p);
};

const PHONE_HEADERS = ['phone', 'mobile', 'tel', 'telephone', 'whatsapp', 'number', 'رقم', 'هاتف', 'موبايل', 'تليفون', 'تلفون', 'واتساب'];
const NAME_HEADERS = ['name', 'owner', 'client', 'contact', 'fullname', 'اسم', 'المالك', 'العميل', 'الاسم'];
const COMPOUND_HEADERS = ['compound', 'project', 'area', 'location', 'كمبوند', 'مشروع', 'منطقة', 'المشروع'];
const CODE_HEADERS = ['code', 'unit', 'unitcode', 'ref', 'كود', 'وحدة', 'الكود'];

function matchHeader(headers: string[], aliases: string[]): number {
  const lower = headers.map((h) => String(h || '').trim().toLowerCase());
  return lower.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));
}

function parseRecipientRows(rows: string[][]): {
  valid: ParsedRecipient[];
  duplicates: number;
  invalid: number;
} {
  if (rows.length === 0) return { valid: [], duplicates: 0, invalid: 0 };

  const first = rows[0].map((c) => String(c || '').trim());
  const firstHasHeader =
    matchHeader(first, PHONE_HEADERS) !== -1 ||
    matchHeader(first, NAME_HEADERS) !== -1 ||
    matchHeader(first, COMPOUND_HEADERS) !== -1 ||
    matchHeader(first, CODE_HEADERS) !== -1;

  let phoneCol = firstHasHeader ? matchHeader(first, PHONE_HEADERS) : -1;
  const nameCol = firstHasHeader ? matchHeader(first, NAME_HEADERS) : -1;
  const compoundCol = firstHasHeader ? matchHeader(first, COMPOUND_HEADERS) : -1;
  const codeCol = firstHasHeader ? matchHeader(first, CODE_HEADERS) : -1;
  const dataRows = firstHasHeader ? rows.slice(1) : rows;

  // Auto-detect phone column when header is missing or unlabeled
  if (phoneCol === -1 && dataRows.length > 0) {
    const sample = dataRows.slice(0, 12);
    const maxCols = Math.max(...sample.map((r) => r.length));
    let bestCol = 0;
    let bestHits = -1;
    for (let c = 0; c < maxCols; c++) {
      let hits = 0;
      for (const r of sample) {
        if (normalizeEgyptianPhone(r[c])) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestCol = c;
      }
    }
    phoneCol = bestCol;
  }

  const seen = new Set<string>();
  const valid: ParsedRecipient[] = [];
  let duplicates = 0;
  let invalid = 0;

  for (const row of dataRows) {
    if (!row || row.every((c) => !String(c || '').trim())) continue;
    const rawPhone = row[phoneCol] ?? '';
    const norm = normalizeEgyptianPhone(rawPhone);
    if (!norm) {
      invalid++;
      continue;
    }
    if (seen.has(norm)) {
      duplicates++;
      continue;
    }
    seen.add(norm);

    const fallbackName =
      nameCol === -1 && row.length >= 2 && phoneCol === 0 && !normalizeEgyptianPhone(row[1])
        ? String(row[1] || '').trim()
        : '';
    const name = (nameCol !== -1 ? String(row[nameCol] || '').trim() : fallbackName) || undefined;
    const compound = compoundCol !== -1 ? String(row[compoundCol] || '').trim() || undefined : undefined;
    const code = codeCol !== -1 ? String(row[codeCol] || '').trim() || undefined : undefined;

    valid.push({ phone: norm, name, compound, code });
  }

  return { valid, duplicates, invalid };
}

export default function MultiLineSenderCenter({
  lines,
  scripts = [],
  isAr,
  onPair,
  onNotify,
  onDispatched,
}: Props) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [rawText, setRawText] = useState('');
  const [uploadedName, setUploadedName] = useState<string | null>(null);
  const [uploadedRows, setUploadedRows] = useState<string[][] | null>(null);
  const [commandInput, setCommandInput] = useState('');

  const [selectedLines, setSelectedLines] = useState<string[]>(() => {
    const safeOwners = lines
      .filter((l) => (l.role || getLineRole(l.id, l.phone)) === 'owners')
      .map((l) => l.id);
    return safeOwners.length > 0 ? safeOwners : lines.slice(0, 1).map((l) => l.id);
  });
  const [cap, setCap] = useState<number>(40);
  const [messageBody, setMessageBody] = useState('');
  const [dispatchMode, setDispatchMode] = useState<'instant' | 'queue'>('queue');
  const [scheduledFor, setScheduledFor] = useState('');
  const [campaignName, setCampaignName] = useState('');
  const [sending, setSending] = useState(false);
  const [lastResult, setLastResult] = useState<DispatchSummary | null>(null);

  const linesWithRole = useMemo(
    () =>
      lines.map((l) => ({
        ...l,
        resolvedRole: l.role || getLineRole(l.id, l.phone),
      })),
    [lines],
  );

  const parsed = useMemo(() => {
    if (uploadedRows) {
      return parseRecipientRows(uploadedRows);
    }
    const trimmed = rawText.trim();
    if (!trimmed) return { valid: [], duplicates: 0, invalid: 0 };
    const result = Papa.parse<string[]>(trimmed, {
      delimiter: '',
      skipEmptyLines: true,
    });
    return parseRecipientRows(result.data || []);
  }, [rawText, uploadedRows]);

  const effectiveRecipients = useMemo(() => {
    const limit = Number.isFinite(cap) && cap > 0 ? Math.min(Math.floor(cap), 500) : parsed.valid.length;
    return parsed.valid.slice(0, limit);
  }, [parsed.valid, cap]);

  const hasProtectedSelected = useMemo(
    () =>
      selectedLines.some((id) => {
        const line = linesWithRole.find((l) => l.id === id);
        return line?.resolvedRole === 'vip' || line?.resolvedRole === 'clients';
      }),
    [selectedLines, linesWithRole],
  );

  const selectSafeOwners = () => {
    const readyOwners = linesWithRole.filter((l) => l.resolvedRole === 'owners' && isReady(l.status)).map((l) => l.id);
    const allOwners = linesWithRole.filter((l) => l.resolvedRole === 'owners').map((l) => l.id);
    const pick = readyOwners.length > 0 ? readyOwners : allOwners;
    setSelectedLines(pick);
    onNotify(
      isAr ? `تم اختيار خطوط الملاك الآمنة (010): ${pick.join(', ') || '—'}` : `Selected safe 010 owner pool: ${pick.join(', ') || 'none'}`,
      'info',
    );
  };

  const selectAllLines = () => {
    setSelectedLines(linesWithRole.map((l) => l.id));
  };

  const toggleLine = (id: string) => {
    setSelectedLines((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const applyCommand = () => {
    const cmd = commandInput.trim().toLowerCase();
    if (!cmd) return;

    // Parse count (e.g., "40", "first 40", "ابعت 40")
    const numMatch = cmd.match(/\b(\d{1,3})\b/);
    let nextCap: number | null = null;
    if (numMatch) {
      const n = Number(numMatch[1]);
      if (n >= 1 && n <= 500) nextCap = n;
    }

    // Parse explicit line numbers (e.g., "line-1", "line 1", "خط 1", "line-6")
    const explicit: string[] = [];
    const lineMatches = cmd.matchAll(/(?:line[-\s]?|خط\s*)(\d+)/gi);
    for (const m of lineMatches) {
      const candidate = `line-${m[1]}`;
      if (linesWithRole.some((l) => l.id === candidate)) {
        explicit.push(candidate);
      }
    }

    if (explicit.length > 0) {
      setSelectedLines(Array.from(new Set(explicit)));
    } else if (/owners|010|ملاك|الملاك|سكراب/.test(cmd)) {
      const owners = linesWithRole.filter((l) => l.resolvedRole === 'owners').map((l) => l.id);
      setSelectedLines(owners);
    } else if (/clients|011|عملاء|العملاء/.test(cmd)) {
      const cls = linesWithRole.filter((l) => l.resolvedRole === 'clients').map((l) => l.id);
      setSelectedLines(cls);
    } else if (/vip|مميز/.test(cmd)) {
      const vips = linesWithRole.filter((l) => l.resolvedRole === 'vip').map((l) => l.id);
      setSelectedLines(vips);
    } else if (/all|5|five|الكل|الخمسة|خمسه/.test(cmd)) {
      setSelectedLines(linesWithRole.map((l) => l.id));
    }

    if (nextCap !== null) {
      setCap(nextCap);
    }
    onNotify(
      isAr
        ? `تم تطبيق الأمر${nextCap ? ` (العدد: ${nextCap})` : ''}`
        : `Command applied${nextCap ? ` (cap: ${nextCap})` : ''}`,
      'ok',
    );
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'xlsx' || ext === 'xls') {
      onNotify(
        isAr
          ? 'احفظ ملف الإكسيل بصيغة CSV أو انسخ الأعمدة والصقها مباشرة في المربع (يتم قراءة الأعمدة تلقائياً بدون إبطاء السيرفر)'
          : 'Export .xlsx as .csv, or copy-paste columns directly from Excel into the box (auto-detects tabs/commas).',
        'info',
      );
      return;
    }

    Papa.parse<string[]>(file, {
      skipEmptyLines: true,
      complete: (res) => {
        setUploadedRows(res.data || []);
        setUploadedName(file.name);
        setRawText('');
        onNotify(
          isAr ? `تم قراءة الملف: ${file.name}` : `Loaded ${file.name} (${res.data?.length ?? 0} rows)`,
          'ok',
        );
      },
      error: (err) => {
        onNotify(`CSV parse error: ${err.message}`, 'bad');
      },
    });
  };

  const clearRecipients = () => {
    setUploadedRows(null);
    setUploadedName(null);
    setRawText('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const insertVar = (token: string) => {
    setMessageBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${token}`);
  };

  const samplePreview = useMemo(() => {
    if (!messageBody.trim()) return '';
    const first = effectiveRecipients[0] || { phone: '+2010XXXXXXXX', name: 'Ahmed', compound: 'Mivida', code: 'SE-101' };
    return messageBody
      .replace(/\{\{name\}\}/gi, first.name || '')
      .replace(/\{\{compound\}\}/gi, first.compound || '')
      .replace(/\{\{code\}\}/gi, first.code || '');
  }, [messageBody, effectiveRecipients]);

  const perLineDistribution = useMemo(() => {
    const counts: Record<string, number> = {};
    if (selectedLines.length === 0) return counts;
    for (let i = 0; i < effectiveRecipients.length; i++) {
      const id = selectedLines[i % selectedLines.length];
      counts[id] = (counts[id] || 0) + 1;
    }
    return counts;
  }, [selectedLines, effectiveRecipients.length]);

  const runDispatch = async () => {
    if (effectiveRecipients.length === 0 || !messageBody.trim()) return;
    if (selectedLines.length === 0) {
      onNotify(isAr ? 'اختر خط واحد على الأقل' : 'Select at least one line', 'bad');
      return;
    }

    if (dispatchMode === 'instant' && effectiveRecipients.length > 60) {
      onNotify(
        isAr
          ? 'الإرسال الفوري بحد أقصى 60 رقم — استخدم Queue / Schedule للأعداد الأكبر'
          : 'Instant send is capped at 60 numbers — switch to Queue / Schedule for larger batches.',
        'info',
      );
      return;
    }

    setSending(true);
    setLastResult(null);
    try {
      if (dispatchMode === 'instant') {
        const res = await fetch('/api/admin/whatsapp/direct-send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipients: effectiveRecipients,
            body: messageBody,
            sessionIds: selectedLines,
            limit: Math.min(effectiveRecipients.length, 60),
          }),
        });
        const json = await res.json().catch(() => null);
        if (json && (json.success || Array.isArray(json.results))) {
          setLastResult({
            kind: 'instant',
            sent: Number(json.sentCount || 0),
            failed: Number(json.failedCount || 0),
            truncated: Boolean(json.truncated),
            bySession: json.bySession || {},
            error: json.error,
          });
          onNotify(
            isAr
              ? `تم الإرسال: ${json.sentCount || 0} ناجح · ${json.failedCount || 0} فشل`
              : `Dispatched: ${json.sentCount || 0} sent · ${json.failedCount || 0} failed`,
            json.failedCount ? 'info' : 'ok',
          );
          onDispatched?.();
        } else {
          setLastResult({ kind: 'instant', error: String(json?.error || 'Dispatch failed') });
          onNotify(String(json?.error || 'Dispatch failed'), 'bad');
        }
      } else {
        const payload: Record<string, unknown> = {
          recipients: effectiveRecipients,
          body: messageBody,
          purpose: 'custom-outreach',
          sessionIds: selectedLines,
          limit: effectiveRecipients.length,
        };
        if (campaignName.trim()) payload.campaignName = campaignName.trim();
        if (scheduledFor) {
          const d = new Date(scheduledFor);
          if (!isNaN(d.getTime())) payload.scheduledFor = d.toISOString();
        }
        const res = await fetch('/api/admin/whatsapp/schedule', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => null);
        if (json && json.success) {
          setLastResult({
            kind: 'queue',
            queued: Number(json.count || 0),
            skippedOptOut: Number(json.skippedOptOut || 0),
            bySession: json.bySession || {},
          });
          onNotify(
            isAr
              ? `تمت الجدولة: ${json.count || 0} رسالة موزعة على ${selectedLines.length} خط`
              : `Queued ${json.count || 0} message(s) across ${selectedLines.length} line(s)`,
            'ok',
          );
          onDispatched?.();
        } else {
          setLastResult({ kind: 'queue', error: String(json?.error || 'Schedule failed') });
          onNotify(String(json?.error || 'Schedule failed'), 'bad');
        }
      }
    } catch {
      onNotify(isAr ? 'خطأ في الاتصال بالخادم' : 'Network error during dispatch', 'bad');
    } finally {
      setSending(false);
    }
  };

  return (
    <div id="iq-sec-sender-center" className="iq-panel">
      <div className="iq-panel-inner">
        <div className="iq-panel-hd">
          <span className="iq-panel-ic">🚀</span>
          <span className="iq-panel-title">
            {isAr ? 'سنتر الإرسال المتعدد وتوزيع الأوامر (5 خطوط)' : 'Multi-Line Sender Center & Command Desk'}
          </span>
          <span className="iq-panel-meta">
            <div className="iq-seg">
              <button className={dispatchMode === 'queue' ? 'is-active' : ''} onClick={() => setDispatchMode('queue')}>
                {isAr ? 'جدولة آمنة' : 'Queue / Paced'}
              </button>
              <button className={dispatchMode === 'instant' ? 'is-active' : ''} onClick={() => setDispatchMode('instant')}>
                {isAr ? 'إرسال فوري' : 'Instant (≤60)'}
              </button>
            </div>
          </span>
        </div>

        <div className="iq-panel-bd" style={{ gap: 12 }}>
          {/* ── Quick Command Bar ── */}
          <div
            style={{
              display: 'flex',
              gap: 8,
              flexWrap: 'wrap',
              alignItems: 'center',
              background: 'rgba(7, 11, 29, 0.6)',
              border: '1px solid var(--iq-edge)',
              borderRadius: 10,
              padding: 8,
            }}
          >
            <input
              className="iq-input"
              style={{ flex: '1 1 240px', fontSize: 11.5 }}
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  applyCommand();
                }
              }}
              placeholder={
                isAr
                  ? 'أمر سريع: "خط 1 ابعت 40" أو "الملاك 30" أو "الكل 50"'
                  : 'Command: "line-1 40", "owners 30", "line-1 line-6 40", "all 50"'
              }
            />
            <button className="iq-btn iq-btn-gold iq-btn-sm" onClick={applyCommand}>
              {isAr ? 'تنفيذ الأمر' : 'Apply Command'}
            </button>
            <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={selectSafeOwners}>
              {isAr ? 'الملاك فقط (010)' : 'Safe 010 Pool'}
            </button>
            <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={selectAllLines}>
              {isAr ? 'الكل' : 'All Lines'}
            </button>
            <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => setSelectedLines([])}>
              {isAr ? 'مسح' : 'Clear'}
            </button>
          </div>

          {/* ── Employee Line Selector Chips + Inline QR ── */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 8 }}>
            {linesWithRole.map((l) => {
              const checked = selectedLines.includes(l.id);
              const ready = isReady(l.status);
              const roleTag = l.resolvedRole === 'vip' ? 'VIP' : l.resolvedRole === 'clients' ? '011' : '010';
              const share = perLineDistribution[l.id] || 0;
              return (
                <div
                  key={l.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '7px 10px',
                    borderRadius: 9,
                    background: checked ? 'rgba(240,192,64,0.1)' : 'rgba(7,11,29,0.55)',
                    border: `1px solid ${checked ? 'rgba(240,192,64,0.5)' : 'var(--iq-edge)'}`,
                  }}
                >
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', flex: 1, minWidth: 0 }}>
                    <input type="checkbox" checked={checked} onChange={() => toggleLine(l.id)} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11 }}>
                        <strong>{l.id}</strong>
                        <span className={`iq-chip ${l.resolvedRole === 'vip' ? 'gold' : l.resolvedRole === 'clients' ? 'ok' : 'cyan'}`} style={{ fontSize: 8.5 }}>
                          {roleTag}
                        </span>
                        <span className={`iq-dot ${ready ? 'ok' : 'warn'}`} />
                      </div>
                      <div style={{ fontSize: 9.5, color: 'var(--iq-faint)', fontFamily: 'var(--iq-font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {fmtPhone(l.phone)} {checked && effectiveRecipients.length > 0 ? `→ ${share} msgs` : ''}
                      </div>
                    </div>
                  </label>
                  <button
                    className="iq-btn iq-btn-ghost iq-btn-sm"
                    style={{ padding: '2px 6px', fontSize: 9.5 }}
                    onClick={() => onPair(l.id)}
                    title={`Show QR for ${l.id}`}
                  >
                    QR
                  </button>
                </div>
              );
            })}
          </div>

          {hasProtectedSelected && (
            <div
              style={{
                padding: '7px 10px',
                borderRadius: 8,
                background: 'rgba(240,192,64,0.12)',
                border: '1px solid rgba(240,192,64,0.45)',
                fontSize: 11,
                color: '#f0c040',
              }}
            >
              ⚠ {isAr
                ? `تم تحديد خط محمي يدوياً (VIP ${SiteConfig.contact.whatsappE164} أو عملاء 011). يُنصح باستخدام خطوط الملاك (010) للحملات الجماعية.`
                : `A protected line (VIP ${SiteConfig.contact.whatsappE164} or 011 Clients) is manually selected. Use Safe 010 Pool for bulk owner outreach.`}
            </div>
          )}

          {/* ── Recipients Intake (CSV Upload / Paste from Excel) + Message Composer ── */}
          <div className="iq-row r-2b">
            <div className="iq-field" style={{ gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <label>{isAr ? 'الأرقام أو شيت CSV / لصق من Excel' : 'Numbers / CSV Upload / Paste from Excel'}</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".csv,.tsv,.txt,.xlsx,.xls"
                    style={{ display: 'none' }}
                    onChange={(e) => handleFileUpload(e.target.files?.[0])}
                  />
                  <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => fileRef.current?.click()}>
                    📎 {isAr ? 'رفع شيت CSV' : 'Upload CSV'}
                  </button>
                  {(uploadedName || rawText) && (
                    <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={clearRecipients}>
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {uploadedName ? (
                <div style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(46,160,67,0.1)', border: '1px solid rgba(46,160,67,0.35)', fontSize: 11 }}>
                  📄 <strong>{uploadedName}</strong> — {parsed.valid.length} valid
                </div>
              ) : (
                <textarea
                  className="iq-textarea"
                  style={{ minHeight: 110, fontFamily: 'var(--iq-font-mono)', fontSize: 11 }}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder={'phone,name,compound,code\n01xxxxxxxxx,Ahmed,Mivida,SE-101\n01xxxxxxxxx,Karim,Palm Hills,SE-204'}
                />
              )}

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 10, color: 'var(--iq-faint)', fontFamily: 'var(--iq-font-mono)' }}>
                <span className="iq-chip ok">Valid: {parsed.valid.length}</span>
                {parsed.duplicates > 0 && <span className="iq-chip warn">Dupes: {parsed.duplicates}</span>}
                {parsed.invalid > 0 && <span className="iq-chip bad">Invalid: {parsed.invalid}</span>}
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, marginLeft: 'auto' }}>
                  <span>{isAr ? 'الحد الأقصى:' : 'Limit:'}</span>
                  <input
                    className="iq-input"
                    type="number"
                    min={1}
                    max={500}
                    style={{ width: 68, padding: '2px 6px', fontSize: 11 }}
                    value={cap}
                    onChange={(e) => setCap(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
                  />
                </label>
              </div>
            </div>

            <div className="iq-field" style={{ gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <label>{isAr ? 'نص الرسالة' : 'Message Template'}</label>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {['{{name}}', '{{compound}}', '{{code}}'].map((tok) => (
                    <button key={tok} type="button" className="iq-btn iq-btn-ghost iq-btn-sm" style={{ padding: '2px 6px', fontSize: 9.5 }} onClick={() => insertVar(tok)}>
                      + {tok}
                    </button>
                  ))}
                  {scripts.length > 0 && (
                    <select
                      className="iq-select"
                      style={{ width: 'auto', fontSize: 9.5, padding: '2px 18px 2px 6px' }}
                      defaultValue=""
                      onChange={(e) => {
                        const found = scripts.find((s) => s.key === e.target.value);
                        if (found) setMessageBody(found.body_ar || '');
                      }}
                    >
                      <option value="">{isAr ? 'قالب جاهز…' : 'Load script…'}</option>
                      {scripts.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.title_ar || s.key}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              <textarea
                className="iq-textarea"
                style={{ minHeight: 110, fontSize: 12, direction: 'rtl' }}
                value={messageBody}
                onChange={(e) => setMessageBody(e.target.value)}
                placeholder={isAr ? 'أهلاً {{name}}، بخصوص وحدتكم في {{compound}} ({{code}})…' : 'Hello {{name}}, regarding your unit in {{compound}} ({{code}})…'}
              />
              {samplePreview && (
                <div style={{ fontSize: 10.5, padding: '6px 9px', borderRadius: 6, background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.22)', direction: 'rtl' }}>
                  <strong style={{ color: '#38bdf8' }}>{isAr ? 'معاينة:' : 'Preview:'}</strong> {samplePreview}
                </div>
              )}
            </div>
          </div>

          {/* ── Schedule Controls + Send Action ── */}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {dispatchMode === 'queue' && (
              <>
                <input
                  className="iq-input"
                  style={{ width: 170, fontSize: 11 }}
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder={isAr ? 'اسم الحملة (اختياري)' : 'Campaign tag (optional)'}
                />
                <input
                  className="iq-input"
                  type="datetime-local"
                  style={{ width: 195, fontSize: 11 }}
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                />
              </>
            )}
            <button
              className={`iq-btn ${dispatchMode === 'instant' ? 'iq-btn-green' : 'iq-btn-gold'}`}
              disabled={sending || effectiveRecipients.length === 0 || !messageBody.trim() || selectedLines.length === 0}
              onClick={runDispatch}
            >
              {sending
                ? '…'
                : dispatchMode === 'instant'
                  ? isAr
                    ? `🚀 إرسال ${effectiveRecipients.length} عبر ${selectedLines.length} خط`
                    : `🚀 Send ${effectiveRecipients.length} via ${selectedLines.length} line(s)`
                  : isAr
                    ? `📅 جدولة ${effectiveRecipients.length} على ${selectedLines.length} خط`
                    : `📅 Queue ${effectiveRecipients.length} across ${selectedLines.length} line(s)`}
            </button>
            <span style={{ fontSize: 9.5, color: 'var(--iq-faint)' }}>
              🛡 {isAr ? 'الجروبات وقائمة عدم الإزعاج (Opt-out) محمية تلقائياً' : 'Groups & opt-outs blocked automatically'}
            </span>
          </div>

          {/* ── Live Dispatch Breakdown Result ── */}
          {lastResult && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 8,
                background: lastResult.error ? 'rgba(248,81,73,0.08)' : 'rgba(46,160,67,0.08)',
                border: `1px solid ${lastResult.error ? 'rgba(248,81,73,0.35)' : 'rgba(46,160,67,0.35)'}`,
                fontSize: 11,
                display: 'flex',
                gap: 10,
                flexWrap: 'wrap',
                alignItems: 'center',
              }}
            >
              {lastResult.error && <span style={{ color: '#f85149' }}>✕ {lastResult.error}</span>}
              {lastResult.kind === 'instant' && !lastResult.error && (
                <span>
                  Sent: <strong>{lastResult.sent ?? 0}</strong> · Failed: <strong>{lastResult.failed ?? 0}</strong>
                  {lastResult.truncated ? ' (truncated at limit)' : ''}
                </span>
              )}
              {lastResult.kind === 'queue' && !lastResult.error && (
                <span>
                  Queued: <strong>{lastResult.queued ?? 0}</strong>
                  {(lastResult.skippedOptOut ?? 0) > 0 ? ` · Skipped opt-out: ${lastResult.skippedOptOut}` : ''}
                </span>
              )}
              {lastResult.bySession &&
                Object.entries(lastResult.bySession).map(([sid, val]) => (
                  <span key={sid} className="iq-chip cyan" style={{ fontSize: 9.5 }}>
                    {sid}: {typeof val === 'number' ? `${val} queued` : `${val.sent ?? 0}✓/${val.failed ?? 0}✕`}
                  </span>
                ))}
            </div>
          )}

          {/* ── Recipient Assignment Preview Table (first 25) ── */}
          {effectiveRecipients.length > 0 && (
            <div className="iq-table-wrap" style={{ maxHeight: 190, overflowY: 'auto' }}>
              <table className="iq-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Phone</th>
                    <th>Name</th>
                    <th>Compound / Code</th>
                    <th>Assigned Line</th>
                  </tr>
                </thead>
                <tbody>
                  {effectiveRecipients.slice(0, 25).map((r, i) => {
                    const assigned = selectedLines.length > 0 ? selectedLines[i % selectedLines.length] : '—';
                    return (
                      <tr key={r.phone}>
                        <td className="iq-mono">{i + 1}</td>
                        <td className="iq-mono">{r.phone}</td>
                        <td>{r.name || '—'}</td>
                        <td>{[r.compound, r.code].filter(Boolean).join(' · ') || '—'}</td>
                        <td>
                          <span className="iq-chip gold" style={{ fontSize: 9 }}>
                            {assigned}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {effectiveRecipients.length > 25 && (
                <div style={{ fontSize: 10, color: 'var(--iq-faint)', padding: '6px 8px', textAlign: 'center' }}>
                  +{effectiveRecipients.length - 25} more recipient(s) ready in batch
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
