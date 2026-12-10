import type { RecordData } from '@sierra-estates/db';
import { buildCommissionReport } from '@/lib/server/commission-report';

/**
 * The commission report is read-only and its whole job is arithmetic, so the
 * arithmetic is what these tests pin: open versus closed, the missing-commission
 * count, the seeded stage list, and the closing-month fallback.
 */

const deals: RecordData[] = [
  {
    id: 'd1',
    lead_id: 'l1',
    listing_id: 'u1',
    agent_id: 'agent-a',
    stage: 'under_contract',
    deal_value: '10000000',
    commission_percentage: '2.5',
    commission_amount: '250000',
    target_closing_date: '2027-01-15',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-05T10:00:00Z',
  },
  {
    id: 'd2',
    lead_id: 'l2',
    listing_id: 'u2',
    agent_id: null,
    stage: 'closed_won',
    deal_value: 4000000,
    commission_percentage: 2,
    commission_amount: 80000,
    target_closing_date: '2026-11-30',
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-12-02T10:00:00Z',
  },
  {
    id: 'd3',
    lead_id: 'l1',
    listing_id: 'u3',
    agent_id: 'agent-a',
    stage: 'proposal',
    deal_value: 6000000,
    commission_percentage: null,
    commission_amount: null,
    target_closing_date: null,
    created_at: '2026-12-04T10:00:00Z',
    updated_at: '2026-12-04T10:00:00Z',
  },
  {
    id: 'd4',
    lead_id: null,
    listing_id: null,
    agent_id: 'agent-b',
    stage: 'closed_lost',
    deal_value: 3000000,
    commission_percentage: 2,
    commission_amount: 60000,
    target_closing_date: '2026-12-20',
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-20T10:00:00Z',
  },
];

const listings = new Map<string, RecordData>([
  ['u1', { id: 'u1', code: 'HP-5F-175K', compound: 'Hyde Park', owner_name: 'Owner One' }],
  ['u2', { id: 'u2', code: 'MT-B14-3U-8.34M', compound: 'Mostakbal', owner_name: 'Owner Two' }],
  ['u3', { id: 'u3', code: 'PT-1A-2M', compound: 'Palm Hills', owner_name: null }],
]);

const leads = new Map<string, RecordData>([
  ['l1', { id: 'l1', full_name: 'Client One' }],
  ['l2', { id: 'l2', full_name: 'Client Two' }],
]);

describe('buildCommissionReport', () => {
  const report = buildCommissionReport(deals, listings, leads, new Date('2026-12-08T06:00:00Z'));

  it('splits open, won and lost exactly once per deal', () => {
    expect(report.totals.dealCount).toBe(4);
    expect(report.totals.openCount).toBe(2);
    expect(report.totals.wonCount).toBe(1);
    expect(report.totals.lostCount).toBe(1);
  });

  it('adds open value and commission from open stages only', () => {
    expect(report.totals.openValue).toBe(16000000);
    expect(report.totals.openCommission).toBe(250000);
    expect(report.totals.wonValue).toBe(4000000);
    expect(report.totals.wonCommission).toBe(80000);
    expect(report.totals.lostValue).toBe(3000000);
  });

  it('counts a deal with value but no commission instead of calling it zero', () => {
    expect(report.totals.missingCommission).toBe(1);
    const blank = report.deals.find((d) => d.id === 'd3');
    expect(blank?.missingCommission).toBe(true);
    expect(blank?.commission).toBe(0);
    expect(blank?.commissionPercentage).toBeNull();
  });

  it('keeps every pipeline stage visible, including empty ones', () => {
    expect(report.byStage.map((b) => b.key)).toEqual([
      'proposal',
      'viewing',
      'offer_made',
      'under_contract',
      'closing',
      'closed_won',
      'closed_lost',
    ]);
    expect(report.byStage.find((b) => b.key === 'viewing')?.dealCount).toBe(0);
    expect(report.byStage.find((b) => b.key === 'closed_won')?.value).toBe(4000000);
  });

  it('groups open deals by closing month and falls back to the creation month', () => {
    const keys = report.byMonth.map((b) => b.key);
    expect(keys).toEqual(['2026-12 (no close date)', '2027-01']);
    expect(report.byMonth.find((b) => b.key === '2027-01')?.value).toBe(10000000);
  });

  it('names owners where the unit records one and says so where it does not', () => {
    const owners = Object.fromEntries(report.byOwner.map((b) => [b.key, b.dealCount]));
    expect(owners['Owner One']).toBe(1);
    expect(owners['owner not recorded']).toBe(1);
  });

  it('groups open deals by agent and leaves closed deals out of that table', () => {
    const agents = report.byAgent.map((b) => b.key);
    expect(agents).toEqual(['agent-a']);
    expect(report.byAgent.find((b) => b.key === 'agent-a')?.dealCount).toBe(2);
    // agent-b only carries a closed-lost deal, so it must not appear as open work.
    expect(agents).not.toContain('agent-b');
  });

  it('carries the joins through to each row without inventing missing ones', () => {
    const lost = report.deals.find((d) => d.id === 'd4');
    expect(lost?.leadName).toBeNull();
    expect(lost?.unitCode).toBeNull();
    expect(lost?.ownerName).toBeNull();
    const open = report.deals.find((d) => d.id === 'd1');
    expect(open?.leadName).toBe('Client One');
    expect(open?.unitCode).toBe('HP-5F-175K');
    expect(open?.ownerName).toBe('Owner One');
  });

  it('reads the camelCase rows listRecords actually returns', () => {
    const rows: RecordData[] = [
      {
        id: 'x1',
        leadId: 'l1',
        listingId: 'u1',
        agentId: 'agent-a',
        stage: 'closing',
        dealValue: 5000000,
        commissionPercentage: 2,
        commissionAmount: 100000,
        targetClosingDate: '2027-02-01',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-02T10:00:00Z',
      },
    ];
    const report = buildCommissionReport(rows, listings, leads);
    expect(report.totals.openValue).toBe(5000000);
    expect(report.totals.openCommission).toBe(100000);
    expect(report.deals[0].leadName).toBe('Client One');
    expect(report.deals[0].ownerName).toBe('Owner One');
    expect(report.byMonth[0].key).toBe('2027-02');
  });

  it('handles an empty pipeline without producing a phantom total', () => {
    const empty = buildCommissionReport([], new Map(), new Map());
    expect(empty.totals.dealCount).toBe(0);
    expect(empty.totals.openValue).toBe(0);
    expect(empty.deals).toEqual([]);
    expect(empty.byMonth).toEqual([]);
  });
});
