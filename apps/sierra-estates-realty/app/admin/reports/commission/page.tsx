import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { listRecords, type RecordData } from '@sierra-estates/db';
import { buildCommissionReport, type CommissionBucket } from '@/lib/server/commission-report';
import { CONSOLE_NAV } from '@/components/admin/console-nav';
import { fmtDateTime } from '@/lib/format/datetime';
import '../../itqane-console.css';
import '../../design/tokens.css';
import '../../design/clay.css';
import './commission.css';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'تقرير العمولات والملاك · Sierra Estates Admin',
  description:
    'قراءة فقط: كل صفقة بمرحلتها وقيمتها وعمولتها، مجموعة بالمرحلة وشهر الإغلاق والمالك والوكيل.',
};

/**
 * /admin/reports/commission — read-only commission and owner report.
 *
 * Reads public.deals (with its lead and unit joins), aggregates it, and shows
 * it. No control on this page writes anything: the numbers are whatever the
 * deals pipeline already holds. Currency is not printed because public.deals
 * records no currency column.
 *
 * CHROME (decided here, 2026-12-23, and the precedent for the pages behind it)
 * ---------------------------------------------------------------------------
 * This page had no design of its own: heading in Times New Roman, five bordered
 * tables on a white page inside the dark console, no header element. Measured
 * in docs/admin-console-inventory-2026-12-23.md, and the first page in its fix
 * order for exactly that reason — the answer it forces is which chrome a page
 * uses when it has none.
 *
 * The answer: the documented iq-shell family, whole.
 *   · .iq-root / .iq-shell / .iq-sidebar / .iq-main / .iq-header / .iq-content,
 *     the same shell /admin/tasks is built on (itqane-console.css).
 *   · The rail is not this page's own list: it renders components/admin/
 *     console-nav.ts, the single section list every console page already reads,
 *     with the current route marked. A page that invents a nav is how the
 *     console got four chromes in the first place.
 *   · One header element (§ "one header"), one stat strip instead of four
 *     bordered cards (board rules §3), and the five tables read as one register
 *     — one head, one row height, hairlines, tabular numbers (rules §3, §4).
 *   · Colour only from the tokens: var(--iq-*) and var(--clay-*), so the page
 *     follows the console's dark/light switch and his navy-and-gold identity
 *     with no palette of its own (rule §8). No literal colour is set here.
 *   · Language follows the console (admin_lang → dir on <html>, set by
 *     AdminThemeSync). Every label on the page is Arabic with its English
 *     beside it, at once, with no toggle — RULES.md R28.
 *   · No client JavaScript: the data is read on the server and nothing here can
 *     write, so the page cannot break another surface.
 *
 * NOTHING ABOUT THE DATA CHANGED. Every number, every column and every group is
 * what the page showed before; only the layout and the language did.
 */

const money = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Western digits with grouping, no currency symbol (deals record no currency). */
function fmt(value: number): string {
  return money.format(Math.round(value));
}

/** A label in both languages at once: Arabic leads, English sits beside it. */
function Bi({ ar, en }: { ar: string; en: string }) {
  return (
    <>
      <span className="cmr-ar">{ar}</span>
      <span className="cmr-en">{en}</span>
    </>
  );
}

function StatCell({
  ar,
  en,
  value,
  hint,
  tone,
}: {
  ar: string;
  en: string;
  value: string;
  hint: string;
  tone?: 'is-warn' | 'is-ok';
}) {
  return (
    <div className={`cmr-stat ${tone ?? ''}`}>
      <span className="cmr-stat-label">
        <Bi ar={ar} en={en} />
      </span>
      <span className="cmr-stat-value">{value}</span>
      <span className="cmr-stat-hint">{hint}</span>
    </div>
  );
}

function BucketTable({
  icon,
  titleAr,
  titleEn,
  firstAr,
  firstEn,
  rows,
  emptyAr,
  emptyEn,
  isStage,
}: {
  icon: string;
  titleAr: string;
  titleEn: string;
  firstAr: string;
  firstEn: string;
  rows: CommissionBucket[];
  emptyAr: string;
  emptyEn: string;
  isStage?: boolean;
}) {
  return (
    <section className="iq-panel">
      <div className="iq-panel-inner">
        <div className="iq-panel-hd">
          <span className="iq-panel-ic" aria-hidden="true">
            {icon}
          </span>
          <span className="iq-panel-title">
            {titleAr} · {titleEn}
          </span>
          <span className="iq-panel-meta">{fmt(rows.length)}</span>
        </div>
        <div className="iq-panel-bd cmr-bd">
          {rows.length === 0 ? (
            <p className="cmr-empty">
              {emptyAr} · {emptyEn}
            </p>
          ) : (
            <div className="cmr-scroll">
              <table className="cmr-table">
                <thead>
                  <tr>
                    <th scope="col">
                      {firstAr}
                      <span className="cmr-th-en">{firstEn}</span>
                    </th>
                    <th scope="col" className="cmr-num">
                      الصفقات
                      <span className="cmr-th-en">Deals</span>
                    </th>
                    <th scope="col" className="cmr-num">
                      القيمة
                      <span className="cmr-th-en">Value</span>
                    </th>
                    <th scope="col" className="cmr-num">
                      العمولة
                      <span className="cmr-th-en">Commission</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.key}>
                      <td className="cmr-group">{isStage ? row.key.replace(/_/g, ' ') : row.key}</td>
                      <td className="cmr-num">{fmt(row.dealCount)}</td>
                      <td className="cmr-num">{fmt(row.value)}</td>
                      <td className="cmr-num">{fmt(row.commission)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export default async function CommissionReportPage() {
  let dealRows: RecordData[] = [];
  let listingRows: RecordData[] = [];
  let leadRows: RecordData[] = [];
  let readError: string | null = null;

  try {
    [dealRows, listingRows, leadRows] = (await Promise.all([
      listRecords('deals', {
        limit: 2000,
        orderBy: { column: 'updatedAt', ascending: false },
        select:
          'id,lead_id,listing_id,agent_id,stage,deal_value,commission_percentage,commission_amount,target_closing_date,created_at,updated_at',
      }),
      listRecords('listings', { select: 'id,code,compound,owner_name', limit: 5000 }),
      listRecords('leads', { select: 'id,full_name', limit: 2000 }),
    ])) as [RecordData[], RecordData[], RecordData[]];
  } catch (err) {
    readError = err instanceof Error ? err.message : String(err);
  }

  const listingById = new Map(listingRows.map((row) => [String(row.id), row as RecordData]));
  const leadById = new Map(leadRows.map((row) => [String(row.id), row as RecordData]));
  const report = buildCommissionReport(dealRows as RecordData[], listingById, leadById);
  const { totals } = report;

  return (
    <div className="iq-root">
      <div className="iq-shell">
        <aside className="iq-sidebar">
          <div className="iq-brand">
            <div className="iq-brand-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/assets/brand/sierra-mark-128.png" alt="" />
            </div>
            <div>
              <div className="iq-brand-name">سييرا إستيتس</div>
              <div className="iq-brand-sub">SIERRA ESTATES · ADMIN</div>
            </div>
          </div>

          <nav className="iq-nav" aria-label="أقسام الكونسول · Console sections">
            <div className="iq-nav-label">الأقسام · SECTIONS</div>
            {CONSOLE_NAV.map((item) => {
              const active = item.href === '/admin/reports/commission';
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`iq-nav-item ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <span className="iq-nav-ic" aria-hidden="true">
                    {item.emoji}
                  </span>
                  <span className="cmr-nav-label">
                    <span>{item.labels.ar}</span>
                    <span className="cmr-nav-en">{item.labels.en}</span>
                  </span>
                </Link>
              );
            })}
          </nav>

          <div className="iq-side-foot">
            <div className="iq-side-cap">قراءة فقط · READ ONLY</div>
          </div>
        </aside>

        <div className="iq-main">
          <header className="iq-header">
            <div className="iq-header-title">
              <h1>
                تقرير العمولات والملاك<span className="iq-sep">·</span>Commission and owner report
              </h1>
              <p>قراءة فقط — مفيش حاجة هنا بتغيّر صفقة ولا مرحلة ولا عمولة</p>
            </div>
            <span className="iq-chip">اتولّد · generated {fmtDateTime(report.generatedAt, 'ar')}</span>
            <Link href="/admin" className="iq-btn iq-btn-ghost iq-btn-sm">
              الكوماند سنتر · Console
            </Link>
          </header>

          <div className="iq-content">
            <p className="cmr-lede">
              المبالغ زي ما هي مسجّلة على كل صفقة، والصفقة ملهاش خانة عملة فمفيش عملة معروضة. كل حاجة على
              الصفحة دي مقروءة من قاعدة البيانات ومفيش زرار بيكتب. <span className="cmr-sub">Read only: nothing
              on this page changes a deal, a stage or a commission, and no currency is shown because a deal
              record carries none.</span>
            </p>

            {readError ? (
              <div className="cmr-banner" role="alert">
                <b>مقدرناش نقرا جدول الصفقات، فمفيش أرقام معروضة بدل رقم يمكن يكون غلط.</b>
                <span className="cmr-sub">
                  The deals table could not be read, so nothing is shown rather than a number that might be
                  wrong.
                </span>
                <code className="cmr-code">{readError}</code>
              </div>
            ) : null}

            <section className="cmr-stats" aria-label="الإجماليات · Totals">
              <StatCell
                ar="الصفقات المسجّلة"
                en="Deals on record"
                value={fmt(totals.dealCount)}
                hint={`مفتوحة ${fmt(totals.openCount)} · مكسوبة ${fmt(totals.wonCount)} · خسرانة ${fmt(totals.lostCount)}`}
              />
              <StatCell
                ar="قيمة الصفقات المفتوحة"
                en="Open pipeline value"
                value={fmt(totals.openValue)}
                hint={`عمولة متوقعة ${fmt(totals.openCommission)}`}
              />
              <StatCell
                ar="عمولة مكسوبة"
                en="Commission won"
                value={fmt(totals.wonCommission)}
                hint={`على ${fmt(totals.wonValue)} قيمة مغلقة`}
              />
              <StatCell
                ar="صفقات ناقصة عمولة"
                en="Deals missing a commission"
                value={fmt(totals.missingCommission)}
                hint={
                  totals.missingCommission
                    ? 'فيها قيمة والعمولة فاضية'
                    : 'كل صفقة ليها قيمة ليها عمولة'
                }
                tone={totals.missingCommission ? 'is-warn' : undefined}
              />
            </section>

            <div className="cmr-grid">
              <BucketTable
                icon="🎯"
                titleAr="بالمرحلة"
                titleEn="By stage"
                firstAr="المرحلة"
                firstEn="Stage"
                rows={report.byStage}
                emptyAr="مفيش صفقات لسه"
                emptyEn="No deals yet"
                isStage
              />
              <BucketTable
                icon="🗓️"
                titleAr="الصفقات المفتوحة بشهر الإغلاق"
                titleEn="Open deals by closing month"
                firstAr="الشهر"
                firstEn="Month"
                rows={report.byMonth}
                emptyAr="مفيش صفقات مفتوحة بتاريخ"
                emptyEn="No open deals with a date"
              />
              <BucketTable
                icon="🏠"
                titleAr="الصفقات المفتوحة بالمالك"
                titleEn="Open deals by owner"
                firstAr="المالك"
                firstEn="Owner"
                rows={report.byOwner}
                emptyAr="مفيش صفقات مفتوحة"
                emptyEn="No open deals"
              />
              <BucketTable
                icon="🧑‍💼"
                titleAr="الصفقات المفتوحة بالوكيل"
                titleEn="Open deals by agent"
                firstAr="الوكيل"
                firstEn="Agent"
                rows={report.byAgent}
                emptyAr="مفيش صفقات مفتوحة"
                emptyEn="No open deals"
              />
            </div>

            <section className="iq-panel">
              <div className="iq-panel-inner">
                <div className="iq-panel-hd">
                  <span className="iq-panel-ic" aria-hidden="true">
                    📋
                  </span>
                  <span className="iq-panel-title">الصفقات · Deals</span>
                  <span className="iq-panel-meta">{fmt(report.deals.length)}</span>
                </div>
                <div className="iq-panel-bd cmr-bd">
                  {report.deals.length === 0 ? (
                    <p className="cmr-empty">
                      مفيش صفقات مسجّلة. مفيش حاجة مزروعة هنا: جدول فاضي معناه إن خط الصفقات فاضي · No deals on
                      record. Nothing is seeded here: an empty table means the pipeline is empty.
                    </p>
                  ) : (
                    <div className="cmr-scroll">
                      <table className="cmr-table cmr-reg-table">
                        <thead>
                          <tr>
                            <th scope="col">
                              العميل<span className="cmr-th-en">Client</span>
                            </th>
                            <th scope="col">
                              الوحدة<span className="cmr-th-en">Unit</span>
                            </th>
                            <th scope="col">
                              المالك<span className="cmr-th-en">Owner</span>
                            </th>
                            <th scope="col">
                              المرحلة<span className="cmr-th-en">Stage</span>
                            </th>
                            <th scope="col" className="cmr-num">
                              القيمة<span className="cmr-th-en">Value</span>
                            </th>
                            <th scope="col" className="cmr-num">
                              العمولة<span className="cmr-th-en">Commission</span>
                            </th>
                            <th scope="col">
                              الإغلاق المستهدف<span className="cmr-th-en">Target close</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.deals.map((deal) => (
                            <tr key={deal.id}>
                              <td className="cmr-group">{deal.leadName ?? 'العميل مش مربوط · client not linked'}</td>
                              <td className="cmr-group">
                                {deal.unitCode ?? 'الوحدة مش مربوطة · unit not linked'}
                                {deal.compound ? <span className="cmr-sub"> · {deal.compound}</span> : null}
                              </td>
                              <td className="cmr-group">{deal.ownerName ?? 'مش مسجّل · not recorded'}</td>
                              <td className="cmr-group">{deal.stage.replace(/_/g, ' ')}</td>
                              <td className="cmr-num">{fmt(deal.value)}</td>
                              <td className={`cmr-num ${deal.missingCommission ? 'cmr-flag' : ''}`}>
                                {deal.missingCommission ? 'مش مسجّلة · not set' : fmt(deal.commission)}
                              </td>
                              <td className="cmr-group">{deal.targetClosingDate ?? 'مفيش تاريخ · no date'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
