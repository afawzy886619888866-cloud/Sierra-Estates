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
import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, MessageCircle, Send, X } from 'lucide-react';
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
