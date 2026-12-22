/**
 * What the lead numbers read today, and what they read with the seller/owner
 * and test exclusions. Read-only: no writes, no PATCH, no DELETE.
 */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
fs.mkdirSync(OUT, { recursive: true });

async function all(table, select, order) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const res = await fetch(`${BASE}/rest/v1/${table}?select=${select}&order=${order}&limit=1000&offset=${off}`, {
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' },
    });
    const d = await res.json();
    if (!Array.isArray(d)) throw new Error(`${table}: ${JSON.stringify(d).slice(0, 300)}`);
    out.push(...d);
    if (d.length < 1000) return out;
  }
}

const isTestName = (n) => /^test([^a-z]|$)/i.test(String(n || '').trim());
const SELLER = new Set(['seller', 'owner']);
const SESSION = /^sess|^cs_|^session/i;

const leads = await all('leads', 'id,full_name,phone,lead_type,status,archived,created_at,assigned_agent_id,source', 'created_at.asc');
const now = Date.now();
const h24 = new Date(now - 86400000).toISOString();

const seller = (l) => SELLER.has(String(l.lead_type || '').toLowerCase());
const archived = (l) => l.archived === true;
const testy = (l) => isTestName(l.full_name);
const clean = (l) => !archived(l) && !seller(l) && !testy(l);

const newAll = leads.filter((l) => l.status === 'new');
const newClean = newAll.filter(clean);

const breakdown = (rows) => ({
  total: rows.length,
  seller_or_owner: rows.filter(seller).length,
  test_named: rows.filter(testy).length,
  archived: rows.filter(archived).length,
  no_phone: rows.filter((l) => !String(l.phone || '').trim()).length,
  session_phone: rows.filter((l) => SESSION.test(String(l.phone || '').trim())).length,
  unassigned: rows.filter((l) => !l.assigned_agent_id).length,
});

const typeCounts = {};
for (const l of leads) { const t = String(l.lead_type || '(none)').toLowerCase(); typeCounts[t] = (typeCounts[t] || 0) + 1; }
const typeCountsNew = {};
for (const l of newAll) { const t = String(l.lead_type || '(none)').toLowerCase(); typeCountsNew[t] = (typeCountsNew[t] || 0) + 1; }

const in24 = leads.filter((l) => l.created_at >= h24);
const dashTest = leads.filter(testy).length;
const dashWon = leads.filter((l) => l.status === 'won').length;
const dashLost = leads.filter((l) => l.status === 'lost').length;
const dashArch = leads.filter(archived).length;

const report = {
  measured_at: new Date().toISOString(),
  leads_rows: leads.length,
  // ── the daily-brief backlog metric ──
  backlog_as_coded: newAll.length,
  backlog_with_filter: newClean.length,
  gap: newAll.length - newClean.length,
  backlog_as_coded_breakdown: breakdown(newAll),
  backlog_with_filter_breakdown: breakdown(newClean),
  // ── 24h metrics ──
  leads_in_24h_as_coded: in24.length,
  leads_in_24h_with_filter: in24.filter(clean).length,
  answered_24h_as_coded: in24.filter((l) => l.status !== 'new').length,
  answered_24h_with_filter: in24.filter((l) => l.status !== 'new' && clean(l)).length,
  // ── dashboard-stats numbers ──
  dashboard: {
    total_rows: leads.length,
    test_named: dashTest,
    won: dashWon,
    lost: dashLost,
    archived: dashArch,
    active_as_dashboard_computes_it: leads.length - dashTest - dashWon - dashLost - dashArch,
    active_with_lead_type_filter: leads.filter(clean).length,
    sellers_counted_as_customers: leads.filter((l) => seller(l) && !archived(l)).length,
  },
  lead_type_all: typeCounts,
  lead_type_status_new: typeCountsNew,
  phone_field_shapes: {
    blank: leads.filter((l) => !String(l.phone || '').trim()).length,
    session_like: leads.filter((l) => SESSION.test(String(l.phone || '').trim())).length,
  },
};
fs.writeFileSync(path.join(OUT, 'lead_metric_audit.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
