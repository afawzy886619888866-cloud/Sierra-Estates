/**
 * Section: Client demand — who asked, who was answered, who is still waiting.
 *
 * Three intake tables exist and they are reported SEPARATELY, never summed:
 *   leads            the main CRM intake (website, WhatsApp, Property Finder)
 *   client_requests  the /request + /add-request pipeline (migration 046)
 *   inquiries        the legacy public contact form
 * One person can legitimately appear in more than one of them, so a combined
 * "total clients" figure would be a number nobody could check. Three honest
 * numbers beat one invented one.
 *
 * "Answered" is read from the row's own status column, not inferred:
 *   leads            status <> 'new' means somebody moved it off the queue
 *   client_requests  status <> 'New'
 *   inquiries        status <> 'new'
 * "Still waiting" is the backlog still sitting on its initial status, at any
 * age — that is the number that shows where the queue is rotting, which is why
 * the backlog figure is not limited to the last 24h.
 */

function isoHoursAgo(now, hours) {
  return new Date(now.getTime() - hours * 3600 * 1000).toISOString();
}

/**
 * Customer leads only, for every lead metric in this section.
 *
 * Three exclusions, each carried by the row itself:
 *   - lead_type seller / owner: an owner who offered us a unit is inventory,
 *     not demand. Counting those as buyer enquiries overstated the unanswered
 *     backlog by 91 rows on 2026-12-22.
 *   - a full_name starting with "test": the same convention as
 *     lib/server/test-leads.ts and v_admin_pf_lead_numbers. Test rows are
 *     evidence, not customers.
 *   - archived: a row archived as a duplicate is not still waiting.
 * A NULL lead_type is kept: a row whose type was never set counts as a
 * customer until someone says otherwise.
 *
 * Proven against the live table before it was written here (see
 * ops/dedupe/verify-lead-filters.mjs): status='new' reads 1,003 unfiltered and
 * 855 with this filter.
 */
const CUSTOMER_LEADS =
  'archived=not.is.true&or=(lead_type.is.null,lead_type.not.in.(seller,owner))&full_name=not.ilike.test*';

export default {
  id: 'client-demand',
  title: 'Client demand',
  needs: ['leads', 'client_requests', 'inquiries'],

  async run(ctx) {
    const { reader, now } = ctx;
    const since24 = isoHoursAgo(now, 24);
    const metrics = [];
    const notes = [];
    const failed = [];

    /** One count, one metric, one provenance string. Nothing shared. */
    const add = async (key, label, table, filter, prov) => {
      const res = await reader.count(table, { filter });
      if (!res.ok) {
        failed.push(`${table} — ${res.error}`);
        return null;
      }
      metrics.push({ key, label, value: res.count, prov });
      return res.count;
    };

    // ── leads ────────────────────────────────────────────────────────────────
    await add(
      'demand.leads_in_24h',
      'Leads in, last 24h',
      'leads',
      `created_at=gte.${since24}&${CUSTOMER_LEADS}`,
      'leads count, created_at >= 24h ago, customers only (no seller/owner, no test, not archived)',
    );
    await add(
      'demand.leads_answered_24h',
      'Leads answered, last 24h',
      'leads',
      `created_at=gte.${since24}&status=neq.new&${CUSTOMER_LEADS}`,
      "leads count, created_at >= 24h, status <> 'new', customers only (no seller/owner, no test, not archived)",
    );
    await add(
      'demand.leads_waiting_24h',
      'Leads from the last 24h still on "new"',
      'leads',
      `created_at=gte.${since24}&status=eq.new&${CUSTOMER_LEADS}`,
      "leads count, created_at >= 24h, status = 'new', customers only (no seller/owner, no test, not archived)",
    );
    await add(
      'demand.leads_backlog',
      'Unanswered lead backlog, any age',
      'leads',
      `status=eq.new&${CUSTOMER_LEADS}`,
      "leads count, status = 'new', customers only (no seller/owner, no test, not archived)",
    );

    // ── timers due on leads nobody owns ──────────────────────────────────────
    // The reminder digest no longer sends these one by one
    // (lib/tasks/lead-timer-digest): a timer whose lead has no advisor is work
    // nobody owns, and thousands of nudges about it only teach a person to
    // ignore the channel. One line here instead, every brief.
    let ownerlessDue = null;
    let ownerlessOldest = null;
    try {
      const unowned = await reader.rows('leads', {
        select: 'id',
        filter: 'assigned_agent_id=is.null',
        limit: 1000,
      });
      if (!unowned.ok) throw new Error(unowned.error || 'leads read failed');
      const ids = unowned.rows.map((r) => String(r.id));
      const nowIso = new Date(now).toISOString();
      let due = 0;
      let oldest = null;
      for (let i = 0; i < ids.length; i += 40) {
        const chunk = ids.slice(i, i + 40).map((x) => `"${x}"`).join(',');
        const filter = `lead_id=in.(${encodeURIComponent(chunk)})&status=in.(pending,overdue)&due_at=lt.${nowIso}`;
        const res = await reader.count('followups', { filter });
        if (!res.ok) throw new Error(res.error || 'followups count failed');
        due += res.count;
        const first = await reader.rows('followups', {
          select: 'due_at',
          filter,
          order: 'due_at.asc',
          limit: 1,
        });
        if (first.ok && first.rows.length) {
          const d = String(first.rows[0].due_at);
          if (!oldest || d < oldest) oldest = d;
        }
      }
      ownerlessDue = due;
      ownerlessOldest = oldest;
    } catch (err) {
      failed.push(`ownerless timers: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (ownerlessDue !== null) {
      metrics.push({
        key: 'demand.ownerless_timer_due',
        label: 'Timers due on leads nobody owns',
        value: ownerlessDue,
        prov:
          'followups (pending/overdue, due_at < now) joined by lead_id to leads with no assigned_agent_id',
      });
      notes.push(
        ownerlessOldest
          ? `Timers due on leads nobody owns: ${ownerlessDue}, oldest due ${String(ownerlessOldest).slice(0, 10)}. They are not sent as individual reminders; this line is the whole of it until someone owns the lead.`
          : `Timers due on leads nobody owns: ${ownerlessDue}, and none carries a due date, which should not be possible. Treat the figure as unverified.`,
      );
    }

    // ── client_requests ──────────────────────────────────────────────────────
    await add(
      'demand.client_requests_24h',
      'Requests in, last 24h',
      'client_requests',
      `created_at=gte.${since24}`,
      'client_requests count, created_at >= 24h ago',
    );
    await add(
      'demand.client_requests_waiting_24h',
      'Requests from the last 24h still on "New"',
      'client_requests',
      `created_at=gte.${since24}&status=eq.New`,
      "client_requests count, created_at >= 24h, status = 'New'",
    );
    await add(
      'demand.client_requests_backlog',
      'Request backlog still on "New", any age',
      'client_requests',
      'status=eq.New',
      "client_requests count, status = 'New'",
    );

    // ── legacy inquiries ─────────────────────────────────────────────────────
    await add(
      'demand.inquiries_24h',
      'Legacy contact-form inquiries, last 24h',
      'inquiries',
      `created_at=gte.${since24}`,
      'inquiries count, created_at >= 24h ago',
    );

    notes.push(
      'leads, client_requests and inquiries are three separate intake tables and are never added together: the same client can appear in more than one.',
    );

    const status = metrics.length === 0 ? 'unavailable' : failed.length ? 'partial' : 'ok';
    if (status === 'unavailable') {
      notes.unshift(
        `NOT COMPUTED — ${failed[0] || 'unknown error'}. Tables it would read: leads, client_requests, inquiries.`,
      );
    } else if (failed.length) {
      notes.unshift(`PARTLY COMPUTED — ${failed[0]}`);
    }
    return { status, metrics, tables: [], notes, failed };
  },
};
