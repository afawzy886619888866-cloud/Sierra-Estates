'use client';

/**
 * SIERRA ESTATES — CLIENT FOLLOW-UP (/admin/client-followup)
 *
 * The owner's approval desk for the daily client follow-up. Every row here is
 * one client, one published unit, one exact message. Nothing goes to Hermes
 * until a row is approved here, and Hermes can only send what it pulls after
 * that.
 *
 * Owner order 2026-12-20 (Telegram anchor 197036565): "بوت متابعة العملاء" —
 * every client, every day, real units and real prices, and he approves.
 *
 * Read + approve only. It cannot compose a message, change a price, or add a
 * client: the plan is built from the database, and this screen decides yes/no.
 */
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, ExternalLink, MessageCircle, RefreshCw, Send, X } from 'lucide-react';
import {
  CcButton,
  CcCard,
  CcEmpty,
  CcError,
  CcKpi,
  CcPageShell,
  CcPill,
  CcSpinner,
  CcUnauthorized,
  mutateApi,
  timeAgo,
  useAdminApi,
} from '@/components/admin/command-center/ui';

interface FollowupPlan {
  planId: string;
  clientRef: string;
  clientName: string;
  phone: string;
  language: 'ar' | 'en';
  unitCode: string | null;
  unitUrl: string | null;
  unitPhoto: string | null;
  unitPriceText: string;
  body: string;
  fingerprint: string;
  scheduledFor: string | null;
  status: string;
}

interface FollowupPayload {
  day: string;
  counts: {
    planned: number;
    proposed: number;
    approved: number;
    sent: number;
    rejected: number;
    skipped: number;
    failed: number;
    with_unit: number;
    without_unit: number;
  };
  canApprove: boolean;
  plans: FollowupPlan[];
  runs: Array<Record<string, unknown>>;
  daily: Array<Record<string, unknown>>;
}

const statusTone = (status: string) => {
  if (status === 'approved') return 'green' as const;
  if (status === 'sent') return 'azure' as const;
  if (status === 'rejected' || status === 'failed') return 'red' as const;
  if (status === 'skipped') return 'neutral' as const;
  return 'amber' as const;
};

const statusLabel: Record<string, string> = {
  proposed: 'مستنية موافقتك',
  approved: 'معتمدة',
  sent: 'اتبعتت',
  rejected: 'مرفوضة',
  skipped: 'اتخطّت',
  failed: 'فشلت',
};

// ─── WhatsApp lines & QR pairing ────────────────────────────────────────────
//
// The station's two lines, read only through the auth-guarded admin proxy
// (/api/admin/whatsapp/qr), never from a localhost URL in the browser: the
// gateway sits on the owner's Windows workstation behind the tunnel, and the
// proxy is the only thing that holds its key.
//
// This strip is status and pairing only. It cannot send, cannot compose, and a
// gateway that is down leaves the approval desk below it exactly as it was.

const WA_LINES = ['line-2', 'line-4'] as const;
type WaLineId = (typeof WA_LINES)[number];

interface WaLineView {
  id: WaLineId;
  status: string;
  hasQr: boolean;
  qrDataUrl: string | null;
  phone: string | null;
}

type WaBadge = 'READY' | 'QR' | 'STARTING' | 'OFFLINE';

const WA_BADGE_TONE: Record<WaBadge, 'green' | 'gold' | 'neutral' | 'red'> = {
  READY: 'green',
  QR: 'gold',
  STARTING: 'neutral',
  OFFLINE: 'red',
};

function waBadge(line: WaLineView): WaBadge {
  const status = String(line.status || '').toLowerCase();
  if (status === 'ready') return 'READY';
  if (status === 'await_qr' || status === 'scan_qr' || line.hasQr) return 'QR';
  if (['starting', 'initializing', 'authenticating', 'restarting', 'unknown'].includes(status)) return 'STARTING';
  return 'OFFLINE';
}

function emptyLine(id: WaLineId): WaLineView {
  return { id, status: 'starting', hasQr: false, qrDataUrl: null, phone: null };
}

/**
 * Polls the proxy for each configured line. Faster while a line is waiting for
 * a scan (the code expires), slow otherwise, and it stops rescheduling itself
 * once the gateway answers unreachable.
 */
function useWhatsAppLines() {
  const [lines, setLines] = useState<WaLineView[]>(() => WA_LINES.map(emptyLine));
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function readLine(id: WaLineId): Promise<{ line: WaLineView; reachable: boolean }> {
      try {
        const res = await fetch(`/api/admin/whatsapp/qr?line=${encodeURIComponent(id)}`, { cache: 'no-store' });
        const body = await res.json().catch(() => null);
        if (!res.ok || !body || body.success !== true) {
          return { line: { ...emptyLine(id), status: 'offline' }, reachable: false };
        }
        return {
          line: {
            id,
            status: String(body.status || 'unknown'),
            hasQr: Boolean(body.hasQr || body.qrDataUrl),
            qrDataUrl: body.qrDataUrl ? String(body.qrDataUrl) : null,
            phone: body.phone ? String(body.phone) : null,
          },
          reachable: true,
        };
      } catch {
        return { line: { ...emptyLine(id), status: 'offline' }, reachable: false };
      }
    }

    async function run() {
      const results = await Promise.all(WA_LINES.map(readLine));
      if (cancelled) return;
      const anyReachable = results.some((result) => result.reachable);
      setLines(results.map((result) => result.line));
      setReachable(anyReachable);
      setLoading(false);
      const pairing = results.some((result) => waBadge(result.line) === 'QR');
      timer = setTimeout(run, anyReachable ? (pairing ? 8000 : 60000) : 45000);
    }

    run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [nonce]);

  return { lines, reachable, loading, refresh: () => setNonce((value) => value + 1) };
}

function WhatsAppLinesStrip() {
  const { lines, reachable, loading, refresh } = useWhatsAppLines();
  const pairing = lines.some((line) => waBadge(line) === 'QR');
  const [open, setOpen] = useState<boolean | null>(null);
  // Open by default only when something needs the owner's hands.
  const expanded = open === null ? pairing : open;

  return (
    <section className="wa-lines p-4 sm:p-5" aria-label="WhatsApp lines and QR pairing">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          className="wa-lines__toggle"
          onClick={() => setOpen(!expanded)}
          aria-expanded={expanded}
        >
          <MessageCircle className="h-4 w-4" aria-hidden />
          <span className="wa-lines__title">WhatsApp Lines &amp; QR Pairing</span>
          <span className="wa-lines__title-ar">ربط خطوط واتساب</span>
          {pairing && <CcPill tone="gold">محتاج مسح · scan</CcPill>}
          {reachable === false && <CcPill tone="red">offline</CcPill>}
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <CcButton variant="ghost" onClick={refresh} disabled={loading}>
            <RefreshCw className="h-4 w-4" aria-hidden /> تحديث · Refresh
          </CcButton>
          <Link href="/admin/whatsapp" className="cc-btn cc-btn-ghost">
            محطة واتساب <ExternalLink className="h-3 w-3" aria-hidden />
          </Link>
        </div>
      </div>

      {expanded && (
        <div className="wa-lines__body mt-3">
          {reachable === false && (
            <p className="wa-lines__offline">
              البوابة مش متاحة دلوقتي، فربط الخطوط هيستنى لما ترجع. طابور الاعتماد تحت شغال عادي.
              <span className="wa-lines__offline-en">
                Gateway unreachable — pairing resumes when it is back. The approval desk below is unaffected.
              </span>
            </p>
          )}

          <div className="wa-lines__grid">
            {lines.map((line) => {
              const badge = waBadge(line);
              return (
                <div key={line.id} className="wa-lines__line">
                  <div className="wa-lines__line-hd">
                    <span className="wa-lines__id">{line.id}</span>
                    <CcPill tone={WA_BADGE_TONE[badge]}>{badge}</CcPill>
                  </div>
                  {line.phone && <span className="wa-lines__phone">+{line.phone}</span>}
                  {badge === 'QR' && line.qrDataUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="wa-lines__qr" src={line.qrDataUrl} alt={`QR ${line.id}`} width={168} height={168} />
                  )}
                  {badge === 'QR' && !line.qrDataUrl && <span className="wa-lines__hint">بنجهّز الكود…</span>}
                  {badge === 'STARTING' && <span className="wa-lines__hint">الخط بيقوم…</span>}
                  {badge === 'OFFLINE' && <span className="wa-lines__hint">الخط واقف، افتح محطة واتساب</span>}
                  {badge === 'READY' && <span className="wa-lines__hint">جاهز للإرسال</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

export default function ClientFollowupConsole() {
  const { data, loading, error, unauthorized, reload } = useAdminApi<FollowupPayload>('/api/admin/client-followup');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const plans = data?.plans ?? [];
  const proposed = useMemo(() => plans.filter((p) => p.status === 'proposed'), [plans]);

  async function act(ids: string[], action: 'approve' | 'reject') {
    if (!ids.length) return;
    setBusy(`${action}:${ids.length}`);
    setActionError(null);
    const result = await mutateApi('/api/admin/client-followup', 'PATCH', { ids, action });
    setBusy(null);
    if (!result.ok) {
      setActionError(String(result.body?.error ?? `فشل الطلب (${result.status})`));
      return;
    }
    reload();
  }

  if (unauthorized) return <CcUnauthorized />;

  return (
    <CcPageShell
      eyebrow="Client follow-up"
      title="متابعة العملاء"
      subtitle="كل عميل، وحدة منشورة واحدة، ورسالة واحدة في الأسبوع. مفيش رسالة بتخرج قبل ما تعتمدها من هنا."
      actions={
        <>
          <Link href="/admin" className="cc-btn cc-btn-ghost">
            <ArrowLeft className="h-4 w-4" aria-hidden /> رجوع
          </Link>
          <CcButton variant="ghost" onClick={reload}>
            تحديث
          </CcButton>
        </>
      }
    >
      {loading && <CcSpinner label="بنجهّز خطة النهاردة" />}
      {error && <CcError message={error} onRetry={reload} />}
      {actionError && <CcError message={actionError} onRetry={() => setActionError(null)} />}

      {/* Line status and pairing sit above the desk: they never block it. */}
      <WhatsAppLinesStrip />

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <CcKpi label="خطة النهاردة" value={String(data.counts.planned)} sub={data.day} tone="gold" />
            <CcKpi label="مستنية موافقتك" value={String(data.counts.proposed)} sub="مفيش إرسال قبل الاعتماد" tone="gold" />
            <CcKpi label="معتمدة ولسه" value={String(data.counts.approved)} sub="هيرمس بيسحبها" tone="green" />
            <CcKpi label="اتبعتت" value={String(data.counts.sent)} sub={`${data.counts.with_unit} بوحدة · ${data.counts.without_unit} من غير وحدة`} tone="azure" />
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <CcButton
              variant="gold"
              disabled={!data.canApprove || !proposed.length || Boolean(busy)}
              onClick={() => act(proposed.map((p) => p.planId), 'approve')}
            >
              <Check className="h-4 w-4" aria-hidden /> اعتمد كل المستنية ({proposed.length})
            </CcButton>
            {!data.canApprove && <CcPill tone="neutral">صلاحيتك للعرض بس — الاعتماد محتاج leads:write:all</CcPill>}
          </div>

          <div className="mt-6 space-y-3">
            {plans.length === 0 && (
              <CcEmpty
                title="مفيش خطة لليوم ده"
                hint="الخطة بتتعمل من الكرون اليومي. لو لسه مفيش صفوف، شغّل /api/cron/client-followup."
              />
            )}

            {plans.map((plan) => (
              <CcCard key={plan.planId} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-base font-semibold text-[#f8f8f8]">{plan.clientName || 'بدون اسم'}</p>
                      <CcPill tone={statusTone(plan.status)}>{statusLabel[plan.status] ?? plan.status}</CcPill>
                      <CcPill tone="neutral">{plan.language === 'ar' ? 'عربي' : 'English'}</CcPill>
                      <span className="text-xs text-[#f5f3ec]/40">{plan.phone}</span>
                    </div>
                    <p className="mt-1 text-xs text-[#f5f3ec]/45">
                      {plan.clientRef} · {plan.scheduledFor ? timeAgo(plan.scheduledFor) : 'بدون وقت'}
                    </p>
                    <p className="mt-2 text-sm text-[#f5f3ec]/70">
                      {plan.unitCode ? (
                        <>
                          وحدة <span className="text-gold-400">{plan.unitCode}</span> · {plan.unitPriceText}
                          {plan.unitUrl && (
                            <>
                              {' · '}
                              <a className="underline decoration-dotted" href={plan.unitUrl} target="_blank" rel="noreferrer">
                                افتح الصفحة
                              </a>
                            </>
                          )}
                        </>
                      ) : (
                        'مفيش وحدة منشورة مطابقة — الرسالة بتسأل عن الطلب'
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <CcButton variant="ghost" onClick={() => setOpen(open === plan.planId ? null : plan.planId)}>
                      <MessageCircle className="h-4 w-4" aria-hidden /> {open === plan.planId ? 'اخفي الرسالة' : 'الرسالة'}
                    </CcButton>
                    {plan.status === 'proposed' && (
                      <>
                        <CcButton
                          variant="gold"
                          disabled={!data.canApprove || Boolean(busy)}
                          onClick={() => act([plan.planId], 'approve')}
                        >
                          <Check className="h-4 w-4" aria-hidden /> اعتمد
                        </CcButton>
                        <CcButton
                          variant="danger"
                          disabled={!data.canApprove || Boolean(busy)}
                          onClick={() => act([plan.planId], 'reject')}
                        >
                          <X className="h-4 w-4" aria-hidden /> ارفض
                        </CcButton>
                      </>
                    )}
                    {plan.status === 'approved' && (
                      <CcPill tone="green">
                        <Send className="mr-1 inline h-3 w-3" aria-hidden /> جاهزة لهيرمس
                      </CcPill>
                    )}
                  </div>
                </div>

                {open === plan.planId && (
                  <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-black/30 p-3 text-sm leading-relaxed text-[#f5f3ec]/85">
                    {plan.body}
                  </pre>
                )}
              </CcCard>
            ))}
          </div>

          <div className="mt-8">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-[#f5f3ec]/45">آخر سبع أيام</h2>
            <CcCard className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wider text-[#f5f3ec]/40">
                    <th className="px-4 py-3">اليوم</th>
                    <th className="px-4 py-3">خطة</th>
                    <th className="px-4 py-3">معتمدة</th>
                    <th className="px-4 py-3">اتبعتت</th>
                    <th className="px-4 py-3">ردود</th>
                    <th className="px-4 py-3">محتاج إنسان</th>
                  </tr>
                </thead>
                <tbody>
                  {data.daily.length === 0 && (
                    <tr>
                      <td className="px-4 py-4 text-[#f5f3ec]/45" colSpan={6}>
                        مفيش بيانات لسه.
                      </td>
                    </tr>
                  )}
                  {data.daily.map((row, index) => (
                    <tr key={String(row.day ?? index)} className="border-t border-white/5">
                      <td className="px-4 py-3">{String(row.day ?? '')}</td>
                      <td className="px-4 py-3">{String(row.planned ?? 0)}</td>
                      <td className="px-4 py-3">{String(row.approved ?? 0)}</td>
                      <td className="px-4 py-3">{String(row.sent ?? 0)}</td>
                      <td className="px-4 py-3">{String(row.replied ?? 0)}</td>
                      <td className="px-4 py-3">{String(row.needs_human ?? row.needsHuman ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CcCard>
          </div>
        </>
      )}
    </CcPageShell>
  );
}
