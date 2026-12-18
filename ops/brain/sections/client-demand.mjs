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
      `created_at=gte.${since24}`,
      'leads count, created_at >= 24h ago',
    );
    await add(
      'demand.leads_answered_24h',
      'Leads answered, last 24h',
      'leads',
      `created_at=gte.${since24}&status=neq.new`,
      "leads count, created_at >= 24h, status <> 'new'",
    );
    await add(
      'demand.leads_waiting_24h',
      'Leads from the last 24h still on "new"',
      'leads',
      `created_at=gte.${since24}&status=eq.new`,
      "leads count, created_at >= 24h, status = 'new'",
    );
    await add(
      'demand.leads_backlog',
      'Unanswered lead backlog, any age',
      'leads',
      'status=eq.new',
      "leads count, status = 'new'",
    );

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
