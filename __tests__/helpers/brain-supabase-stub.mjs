/**
 * A stubbed Supabase REST layer for the daily-brief tests.
 *
 * The brief's production path (mode 'supabase') reads PostgREST. There is no
 * project to point at from a unit test, so this evaluates the handful of filter
 * operators the brief actually uses against in-memory fixture rows and answers
 * with the same shapes PostgREST does — including the `content-range` header the
 * exact-count path depends on.
 *
 * The fixture numbers are TEST FIXTURES, chosen so every metric is a distinct
 * number and an arithmetic mistake shows up. They are not production data and
 * must never be presented as a brief.
 */

/** Parse the PostgREST filter params the brief uses into predicates. */
function matches(row, params) {
  for (const [col, expr] of params) {
    if (['select', 'limit', 'offset', 'order'].includes(col)) continue;
    const value = row[col];

    if (expr.startsWith('eq.')) {
      if (String(value) !== expr.slice(3)) return false;
    } else if (expr.startsWith('neq.')) {
      if (String(value) === expr.slice(4)) return false;
    } else if (expr.startsWith('gte.')) {
      if (!(String(value) >= expr.slice(4))) return false;
    } else if (expr.startsWith('lte.')) {
      if (!(String(value) <= expr.slice(4))) return false;
    } else if (expr.startsWith('lt.')) {
      // Timers are due when due_at < now: a strict comparison, and one the stub
      // has to model rather than ignore, or a future due date counts as due.
      if (value == null || !(String(value) < expr.slice(3))) return false;
    } else if (expr.startsWith('gt.')) {
      if (value == null || !(String(value) > expr.slice(3))) return false;
    } else if (expr.startsWith('is.')) {
      const want = expr.slice(3);
      if (want === 'false' && value !== false) return false;
      if (want === 'true' && value !== true) return false;
      if (want === 'null' && value != null) return false;
    } else if (expr.startsWith('in.(')) {
      const list = expr
        .slice(4, -1)
        .split(',')
        .map((v) => v.replace(/^"|"$/g, ''));
      if (!list.includes(String(value))) return false;
    } else if (expr.startsWith('not.in.(')) {
      const list = expr
        .slice(8, -1)
        .split(',')
        .map((v) => v.replace(/^"|"$/g, ''));
      if (list.includes(String(value))) return false;
    }
  }
  return true;
}

/**
 * @param {Record<string, object[]>} tables  fixture rows per table
 * @returns a fetch implementation
 */
export function createSupabaseStub(tables) {
  const calls = [];

  async function fetchImpl(url) {
    const parsed = new URL(url);
    const table = parsed.pathname.split('/').pop();
    const params = [...parsed.searchParams.entries()];
    calls.push({ table, params: Object.fromEntries(params) });

    const all = tables[table];
    if (!all) {
      return {
        ok: false,
        status: 404,
        text: async () => JSON.stringify({ message: `relation "${table}" does not exist` }),
        json: async () => ({}),
        headers: { get: () => null },
      };
    }

    const filtered = all.filter((row) => matches(row, params));
    const limit = Number(parsed.searchParams.get('limit') || filtered.length);
    const offset = Number(parsed.searchParams.get('offset') || 0);
    const page = filtered.slice(offset, offset + limit);

    return {
      ok: true,
      status: 200,
      headers: {
        get: (name) => (name.toLowerCase() === 'content-range' ? `0-${Math.max(page.length - 1, 0)}/${filtered.length}` : null),
      },
      json: async () => page,
      text: async () => JSON.stringify(page),
    };
  }

  return { fetchImpl, calls };
}

const recent = (hoursAgo) => new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString();

/** The fixture the tests run against. Deliberately distinctive numbers. */
export function briefFixtures() {
  const sent = Array.from({ length: 12 }, (_, i) => ({
    id: `send-${i}`,
    phone: `2010000000${String(i).padStart(2, '0')}`,
    dry_run: false,
    sent_at: recent(2),
  }));
  // Dry-run rows must never be counted as sends.
  const dryRuns = Array.from({ length: 3 }, (_, i) => ({
    id: `dry-${i}`,
    phone: `2019990000${i}`,
    dry_run: true,
    sent_at: recent(1),
  }));

  const claims = [
    ...sent.map((s) => ({ phone: s.phone })),
    ...Array.from({ length: 28 }, (_, i) => ({ phone: `2018880000${String(i).padStart(2, '0')}` })),
  ];

  return {
    owner_outreach_log: [...sent, ...dryRuns],
    owner_outreach_claims: claims, // 40 phones ever contacted
    // Two of the senders wrote back; one stranger did too (must not count).
    owner_inbound_events: [
      { sender: sent[0].phone, source: 'whatsapp', received_at: recent(1) },
      { sender: sent[1].phone, source: 'whatsapp', received_at: recent(2) },
      { sender: '20177777777', source: 'whatsapp', received_at: recent(1) },
    ],
    owner_listing_intakes: [
      { id: 'i1', state: 'RECEIVED', created_at: recent(3), updated_at: recent(3) },
      { id: 'i2', state: 'REVIEW_REQUIRED', created_at: recent(5), updated_at: recent(5) },
      { id: 'i3', state: 'PUBLISHED', created_at: recent(40), updated_at: recent(4) },
      { id: 'i4', state: 'NEEDS_INFORMATION', created_at: recent(60), updated_at: recent(6) },
    ],
    leads: [
      ...Array.from({ length: 5 }, (_, i) => ({ id: `l-new-${i}`, status: 'new', created_at: recent(3), target_compound: 'Hyde Park', zone: null, mode: 'sale' })),
      ...Array.from({ length: 2 }, (_, i) => ({ id: `l-done-${i}`, status: 'contacted', created_at: recent(4), target_compound: 'Mivida', zone: null, mode: 'rent' })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `l-old-${i}`, status: 'new', created_at: recent(24 * 20), target_compound: 'Taj City', zone: null, mode: 'sale' })),
    ],
    // Timers due on leads nobody owns. Three are due now (two pending, one
    // overdue); the fourth is due tomorrow and must not count, which is what
    // pins the `due_at=lt.now` comparison rather than a bare status filter.
    followups: [
      { id: 'f1', lead_id: 'l-new-0', status: 'pending', due_at: recent(30) },
      { id: 'f2', lead_id: 'l-new-1', status: 'overdue', due_at: recent(50) },
      { id: 'f3', lead_id: 'l-old-0', status: 'pending', due_at: recent(24 * 5) },
      { id: 'f4', lead_id: 'l-new-2', status: 'pending', due_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString() },
    ],
    client_requests: [
      { id: 'r1', status: 'New', created_at: recent(2), compound_zone: 'New Cairo', transaction_type: 'Sale' },
      { id: 'r2', status: 'Contacted', created_at: recent(3), compound_zone: 'Villette', transaction_type: 'Rent' },
      { id: 'r3', status: 'New', created_at: recent(24 * 10), compound_zone: 'Al Rehab', transaction_type: 'Sale' },
    ],
    inquiries: [{ id: 'q1', status: 'new', created_at: recent(2) }],
    compounds: [
      { name: 'Hyde Park', zone: '5th Settlement' },
      { name: 'Mivida', zone: '5th Settlement' },
      { name: 'Villette', zone: '5th Settlement' },
      { name: 'New Cairo', zone: 'New Cairo' },
      { name: 'Taj City', zone: 'New Cairo' },
      { name: 'Al Rehab', zone: 'Rehab' },
    ],
    listings: [
      ...Array.from({ length: 4 }, () => ({ id: `u-hp-${Math.random()}`, compound: 'Hyde Park', status: 'available' })),
      ...Array.from({ length: 2 }, () => ({ id: `u-mv-${Math.random()}`, compound: 'Mivida', status: 'available' })),
      ...Array.from({ length: 1 }, () => ({ id: `u-nc-${Math.random()}`, compound: 'New Cairo', status: 'available' })),
      ...Array.from({ length: 1 }, () => ({ id: `u-x-${Math.random()}`, compound: '3 beds', status: 'available' })),
      // Not sellable: must be excluded from supply.
      ...Array.from({ length: 9 }, () => ({ id: `u-arch-${Math.random()}`, compound: 'Hyde Park', status: 'archived' })),
    ],
  };
}
