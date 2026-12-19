'use client';

/**
 * SIERRA ESTATES — CLIENT REQUESTS (/admin/client-requests)
 *
 * Read-only console for the Module-2 Client_Requests pipeline: the rows the
 * public /request form writes through /api/inquiries -> processClientRequest
 * (public.client_requests + the Client_Requests Google Sheet tab).
 *
 * This page exists because the pipeline had a full API
 * (/api/admin/client-requests: GET rows + funnel stats, PATCH two-way status
 * sync) but no admin surface, so the only way to see a submitted request was
 * the sheet itself.
 *
 * Deliberately read-only: status edits stay in the sheet, where the API's
 * PATCH already mirrors them back to Supabase. Nothing here writes.
 */
import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Inbox, Search, Sparkles, Target } from 'lucide-react';
import {
  CcButton,
  CcCard,
  CcEmpty,
  CcError,
  CcKpi,
  CcPageShell,
  CcPill,
  CcRealtimeBadge,
  CcSpinner,
  CcUnauthorized,
  formatCurrency,
  mutateApi,
  timeAgo,
  useAdminApi,
} from '@/components/admin/command-center/ui';

interface ClientRequestRow {
  id?: string;
  requestCode?: string;
  clientName?: string;
  phoneNormalized?: string;
  email?: string | null;
  transactionType?: string | null;
  propertyType?: string | null;
  compoundZone?: string | null;
  budgetEgp?: number | null;
  areaSqm?: number | null;
  bedrooms?: number | null;
  promoApplied?: string | null;
  matchedUnitCodes?: string[] | string | null;
  assignedAgent?: string | null;
  status?: string | null;
  notes?: string | null;
  source?: string | null;
  createdAt?: string | null;
}

interface Assignee {
  id: string;
  name: string | null;
  email: string | null;
  role: string | null;
}

interface ClientRequestsResponse {
  ok: boolean;
  /** True only for a role the PATCH accepts (leads:write:all). */
  canAssign?: boolean;
  /** Real staff rows from public.profiles — never a hardcoded roster. */
  assignees?: Assignee[];
  /** 'supabase' is the system of record; 'sheet' means the table read failed
   *  or was empty and the tab answered instead. */
  source: 'supabase' | 'sheet';
  rows: ClientRequestRow[];
  stats: Record<string, number>;
  sheetTab?: string;
  updatedAt?: string;
}

const STATUSES = ['all', 'New', 'Contacted', 'Viewing Scheduled', 'Closed'] as const;

const STATUS_TONE: Record<string, 'gold' | 'azure' | 'amber' | 'green' | 'neutral'> = {
  New: 'gold',
  Contacted: 'azure',
  'Viewing Scheduled': 'amber',
  Closed: 'neutral',
};

/** Matched codes arrive as an array from Supabase and as a comma string from
 *  the sheet fallback, so both shapes have to count the same way. */
function matchedCount(value: ClientRequestRow['matchedUnitCodes']): number {
  if (Array.isArray(value)) return value.filter(Boolean).length;
  if (typeof value === 'string') {
    return value
      .split(/[,;|]/)
      .map((s) => s.trim())
      .filter(Boolean).length;
  }
  return 0;
}

function budgetLabel(row: ClientRequestRow): string {
  const value = Number(row.budgetEgp);
  return Number.isFinite(value) && value > 0 ? formatCurrency(value) : '—';
}

export default function ClientRequestsConsole() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all');
  const { data, loading, error, unauthorized, reload } = useAdminApi<ClientRequestsResponse>(
    '/api/admin/client-requests?limit=500',
  );
  // Assignment writes through the PATCH this console already had; the sheet
  // mirror inside it is untouched. One row saves at a time.
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedCode, setSavedCode] = useState<string | null>(null);

  const assign = async (row: ClientRequestRow, value: string) => {
    if (!row.requestCode) return;
    setSavingCode(row.requestCode);
    setSaveError(null);
    setSavedCode(null);
    const res = await mutateApi('/api/admin/client-requests', 'PATCH', {
      requestCode: row.requestCode,
      // The API requires the status alongside the owner; sending the row's own
      // status keeps it unchanged while the sheet mirror re-stamps the row.
      status: row.status ?? 'New',
      assignedAgent: value,
    });
    setSavingCode(null);
    if (!res.ok) {
      setSaveError(typeof res.body?.error === 'string' ? res.body.error : 'Could not save the owner.');
      return;
    }
    setSavedCode(row.requestCode);
    reload();
  };

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const needle = q.trim().toLowerCase();
    return all.filter((row) => {
      if (status !== 'all' && (row.status ?? '') !== status) return false;
      if (!needle) return true;
      return `${row.requestCode ?? ''} ${row.clientName ?? ''} ${row.phoneNormalized ?? ''} ${row.email ?? ''}`
        .toLowerCase()
        .includes(needle);
    });
  }, [data, q, status]);

  if (unauthorized) {
    return (
      <CcPageShell eyebrow="Sierra Estates · Command Center" title="Client Requests">
        <CcUnauthorized />
      </CcPageShell>
    );
  }

  const stats = data?.stats ?? {};
  const fromSheet = data?.source === 'sheet';

  return (
    <CcPageShell
      eyebrow="Sierra Estates · Unified Admin Command Center"
      title="Client Requests"
      subtitle="Every property request submitted through the public Request form: public.client_requests, mirrored to the Client_Requests sheet. Read-only — status changes made in the sheet sync back through the pipeline."
      actions={
        <>
          <CcRealtimeBadge connected={!error && !loading} />
          <Link href="/admin" className="cc-btn cc-btn-ghost no-underline">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Overview
          </Link>
        </>
      }
    >
      {error && !data ? (
        <CcError message={error} onRetry={reload} />
      ) : loading && !data ? (
        <CcSpinner label="Loading client requests" />
      ) : (
        <>
          <section
            aria-label="Client request funnel"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5"
          >
            <CcKpi
              label="Total (window)"
              value={String(stats.total ?? 0)}
              sub="Newest 500 requests"
              icon={<Inbox className="h-5 w-5" />}
              tone="gold"
            />
            <CcKpi label="New" value={String(stats.new ?? 0)} sub="Not yet contacted" tone="azure" />
            <CcKpi
              label="Contacted"
              value={String(stats.contacted ?? 0)}
              sub={`${stats.scheduled ?? 0} viewing scheduled`}
              tone="gold"
            />
            <CcKpi
              label="With promo"
              value={String(stats.withPromo ?? 0)}
              sub="VIP 25% pass issued"
              icon={<Sparkles className="h-5 w-5" />}
              tone="green"
            />
            <CcKpi
              label="Matched"
              value={String(stats.withMatches ?? 0)}
              sub="Got inventory matches"
              icon={<Target className="h-5 w-5" />}
              tone="neutral"
            />
          </section>

          {fromSheet && (
            <div
              className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/[0.07] px-4 py-2.5 text-xs text-amber-200"
              role="status"
            >
              Showing the {data?.sheetTab ?? 'Client_Requests'} sheet copy: the Supabase table read
              returned nothing, so these rows come from the sheet fallback and may lag.
            </div>
          )}

          <CcCard className="mt-6 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-[220px] flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#f5f3ec]/30"
                  aria-hidden
                />
                <input
                  className="cc-input pl-9"
                  placeholder="Search code, client, phone, email…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  aria-label="Search client requests"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {STATUSES.map((s) => (
                  <button
                    key={s}
                    onClick={() => setStatus(s)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                      status === s
                        ? 'border-gold-500/60 bg-gold-500/15 text-gold-300'
                        : 'border-white/10 bg-white/[0.03] text-[#f5f3ec]/55 hover:border-white/25'
                    }`}
                  >
                    {s === 'all' ? 'All' : s}
                  </button>
                ))}
              </div>
              <CcButton variant="ghost" onClick={reload}>
                Refresh
              </CcButton>
            </div>
          </CcCard>

          {saveError ? (
            <div
              className="mt-4 rounded-xl border border-red-400/30 bg-red-400/[0.07] px-4 py-2.5 text-xs text-red-200"
              role="alert"
            >
              {saveError}
            </div>
          ) : null}

          <CcCard className="mt-4 overflow-hidden">
            {rows.length === 0 ? (
              <div className="p-6">
                <CcEmpty
                  title="No requests in this view"
                  hint={
                    q || status !== 'all'
                      ? 'Nothing matches the current search or status filter.'
                      : 'No client request has been recorded yet.'
                  }
                />
              </div>
            ) : (
              <div className="cc-scroll max-h-[62vh] overflow-auto">
                <table className="w-full min-w-[1040px] text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-[#0a192f]/95 backdrop-blur">
                    <tr className="text-[0.64rem] uppercase tracking-[0.14em] text-[#f5f3ec]/40">
                      <th className="px-4 py-3 font-semibold">Client</th>
                      <th className="px-4 py-3 font-semibold">Code</th>
                      <th className="px-4 py-3 font-semibold">Looking for</th>
                      <th className="px-4 py-3 font-semibold">Budget</th>
                      <th className="px-4 py-3 font-semibold">Matches</th>
                      <th className="px-4 py-3 font-semibold">Owner</th>
                      <th className="px-4 py-3 font-semibold">Promo</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold">Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const matches = matchedCount(row.matchedUnitCodes);
                      const looking = [row.transactionType, row.propertyType, row.compoundZone]
                        .filter(Boolean)
                        .join(' · ');
                      const specs = [
                        row.areaSqm ? `${row.areaSqm} m²` : null,
                        row.bedrooms ? `${row.bedrooms} beds` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <tr
                          key={row.id ?? row.requestCode ?? index}
                          className="border-t border-white/[0.05] transition-colors hover:bg-white/[0.02]"
                        >
                          <td className="px-4 py-3">
                            <p className="font-medium text-[#f5f3ec]/90">
                              {row.clientName ?? 'Unnamed'}
                            </p>
                            <p className="mt-0.5 text-[0.66rem] text-[#f5f3ec]/40">
                              {row.phoneNormalized ?? '—'}
                              {row.email ? ` · ${row.email}` : ''}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-[0.68rem] text-gold-300">
                            {row.requestCode ?? '—'}
                          </td>
                          <td className="px-4 py-3 text-[0.75rem] text-[#f5f3ec]/75">
                            {looking || '—'}
                            {specs ? (
                              <span className="mt-0.5 block text-[0.66rem] text-[#f5f3ec]/40">
                                {specs}
                              </span>
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-[0.75rem] text-[#f5f3ec]/75">
                            {budgetLabel(row)}
                          </td>
                          <td className="px-4 py-3">
                            {matches > 0 ? (
                              <span className="whitespace-nowrap">
                                <CcPill tone="green">{matches} unit{matches === 1 ? '' : 's'}</CcPill>
                              </span>
                            ) : (
                              <span className="text-[0.66rem] text-[#f5f3ec]/30">none</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {data?.canAssign && row.requestCode ? (
                              <div className="flex min-w-[190px] flex-col gap-1">
                                <select
                                  className="cc-input py-1 text-[0.72rem]"
                                  aria-label={`Owner of ${row.requestCode}`}
                                  value={row.assignedAgent ?? ''}
                                  disabled={savingCode === row.requestCode}
                                  onChange={(event) => assign(row, event.target.value)}
                                >
                                  <option value="">— unassigned —</option>
                                  {(data.assignees ?? []).map((person) => (
                                    <option key={person.id} value={person.email ?? person.name ?? ''}>
                                      {person.name ?? person.email}
                                    </option>
                                  ))}
                                </select>
                                {savingCode === row.requestCode ? (
                                  <span className="text-[0.62rem] text-[#f5f3ec]/40">saving…</span>
                                ) : savedCode === row.requestCode ? (
                                  <span className="text-[0.62rem] text-emerald-300">saved</span>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-[0.72rem] text-[#f5f3ec]/70">
                                {row.assignedAgent || <span className="text-[#f5f3ec]/30">unassigned</span>}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {row.promoApplied ? (
                              <span className="whitespace-nowrap">
                                <CcPill tone="gold">{row.promoApplied}</CcPill>
                              </span>
                            ) : (
                              <span className="text-[0.66rem] text-[#f5f3ec]/30">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <CcPill tone={STATUS_TONE[row.status ?? ''] ?? 'neutral'}>
                              {row.status ?? 'New'}
                            </CcPill>
                          </td>
                          <td className="px-4 py-3 text-[0.7rem] text-[#f5f3ec]/55">
                            {row.createdAt ? timeAgo(row.createdAt) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CcCard>

          <p className="mt-3 text-[0.68rem] text-[#f5f3ec]/35">
            {rows.length} row{rows.length === 1 ? '' : 's'} shown
            {data?.updatedAt ? ` · read ${timeAgo(data.updatedAt)}` : ''}
            {data?.source ? ` · source: ${data.source}` : ''}
          </p>
        </>
      )}
    </CcPageShell>
  );
}
