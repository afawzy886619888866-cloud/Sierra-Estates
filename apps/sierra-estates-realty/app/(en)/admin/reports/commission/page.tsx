import React from 'react';
import Link from 'next/link';
import { listRecords, type RecordData } from '@sierra-estates/db';
import { buildCommissionReport, type CommissionBucket } from '@/lib/server/commission-report';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /admin/reports/commission — read-only commission and owner report.
 *
 * Reads public.deals (with its lead and unit joins), aggregates it, and shows
 * it. No control on this page writes anything: the numbers are whatever the
 * deals pipeline already holds. Currency is not printed because public.deals
 * records no currency column.
 */

const money = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

function fmt(value: number): string {
  return money.format(Math.round(value));
}

function Card({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div style={{ border: '1px solid #dbe4ee', borderRadius: 12, padding: '14px 16px', background: '#fff', minWidth: 0 }}>
      <div style={{ fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#5b7186' }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 600, color: '#081426', marginTop: 6 }}>{value}</div>
      {hint ? <div style={{ fontSize: 12, color: '#6b8299', marginTop: 4 }}>{hint}</div> : null}
    </div>
  );
}

function BucketTable({ title, rows, emptyText }: { title: string; rows: CommissionBucket[]; emptyText: string }) {
  return (
    <section style={{ marginTop: 28 }}>
      <h2 style={{ fontSize: 16, fontWeight: 600, color: '#081426', margin: '0 0 10px' }}>{title}</h2>
      {rows.length === 0 ? (
        <p style={{ fontSize: 13, color: '#6b8299', margin: 0 }}>{emptyText}</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: '#5b7186', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee' }}>{title.includes('stage') ? 'Stage' : 'Group'}</th>
              <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee', textAlign: 'right' }}>Deals</th>
              <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee', textAlign: 'right' }}>Value</th>
              <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee', textAlign: 'right' }}>Commission</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8', color: '#081426' }}>
                  {title.includes('stage') ? row.key.replace(/_/g, ' ') : row.key}
                </td>
                <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8', textAlign: 'right' }}>{row.dealCount}</td>
                <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8', textAlign: 'right' }}>{fmt(row.value)}</td>
                <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8', textAlign: 'right' }}>{fmt(row.commission)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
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
    // Opaque surface: the admin shell paints a fixed watermark behind the page,
    // and a transparent page lets it show through the tables.
    <div style={{ background: '#fbfcfd', minHeight: '100vh', color: '#081426' }}>
    <main style={{ padding: '28px 32px 64px', maxWidth: 1180, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0 }}>Commission and owner report</h1>
          <p style={{ fontSize: 13, color: '#5b7186', margin: '6px 0 0' }}>
            Read only. Nothing on this page changes a deal, a stage or a commission. Amounts are as recorded on each
            deal; the deal record carries no currency field, so none is shown.
          </p>
        </div>
        <Link href="/admin" style={{ fontSize: 13, color: '#1a6fd4', textDecoration: 'none' }}>
          Back to console
        </Link>
      </div>

      {readError ? (
        <p style={{ marginTop: 20, padding: '12px 14px', borderRadius: 10, background: '#fff4e5', color: '#8a4b00', fontSize: 13 }}>
          The deals table could not be read, so nothing is shown rather than a number that might be wrong. Reason: {readError}
        </p>
      ) : null}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginTop: 20 }}>
        <Card label="Deals on record" value={fmt(totals.dealCount)} hint={`${totals.openCount} open, ${totals.wonCount} won, ${totals.lostCount} lost`} />
        <Card label="Open pipeline value" value={fmt(totals.openValue)} hint={`${fmt(totals.openCommission)} commission expected`} />
        <Card label="Commission won" value={fmt(totals.wonCommission)} hint={`on ${fmt(totals.wonValue)} of closed value`} />
        <Card
          label="Deals missing a commission"
          value={fmt(totals.missingCommission)}
          hint={totals.missingCommission ? 'Value set, commission amount blank' : 'Every deal with a value has a commission'}
        />
      </div>

      <BucketTable title="By stage" rows={report.byStage} emptyText="No deals yet." />
      <BucketTable title="Open deals by closing month" rows={report.byMonth} emptyText="No open deals with a date." />
      <BucketTable title="Open deals by owner" rows={report.byOwner} emptyText="No open deals." />
      <BucketTable title="Open deals by agent" rows={report.byAgent} emptyText="No open deals." />

      <section style={{ marginTop: 28 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 10px' }}>Deals</h2>
        {report.deals.length === 0 ? (
          <p style={{ fontSize: 13, color: '#6b8299', margin: 0 }}>
            No deals on record. Nothing is seeded here: an empty table means the pipeline is empty.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 720 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: '#5b7186', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee' }}>Client</th>
                <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee' }}>Unit</th>
                <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee' }}>Owner</th>
                <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee' }}>Stage</th>
                <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee', textAlign: 'right' }}>Value</th>
                <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee', textAlign: 'right' }}>Commission</th>
                <th style={{ padding: '6px 8px', borderBottom: '1px solid #dbe4ee' }}>Target close</th>
              </tr>
            </thead>
            <tbody>
              {report.deals.map((deal) => (
                <tr key={deal.id}>
                  <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8' }}>{deal.leadName ?? 'client not linked'}</td>
                  <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8' }}>
                    {deal.unitCode ?? 'unit not linked'}
                    {deal.compound ? <span style={{ color: '#6b8299' }}> · {deal.compound}</span> : null}
                  </td>
                  <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8' }}>{deal.ownerName ?? 'not recorded'}</td>
                  <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8' }}>{deal.stage.replace(/_/g, ' ')}</td>
                  <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8', textAlign: 'right' }}>{fmt(deal.value)}</td>
                  <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8', textAlign: 'right', color: deal.missingCommission ? '#b45309' : undefined }}>
                    {deal.missingCommission ? 'not set' : fmt(deal.commission)}
                  </td>
                  <td style={{ padding: '6px 8px', borderBottom: '1px solid #eef3f8' }}>{deal.targetClosingDate ?? 'no date'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>
    </main>
    </div>
  );
}
