/**
 * A timer inherits its lead's advisor.
 *
 * One rule, applied per lead group: where the LEAD has an advisor and the
 * TIMER has none, the timer takes the lead's advisor. A timer that already
 * carries a different agent is never touched: the filter is agent_id=is.null,
 * so a deliberate assignment cannot be overwritten by this statement.
 *
 * Every row it writes is marked assigned_by='system:lead-ownership-backfill',
 * so a later report can tell these apart from a person's assignment.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const DRY = process.env.DRY === '1';
// assigned_by is a uuid column (a person), so a bulk backfill leaves it null
// and marks itself in assigned_by_name, which is text and reads on screen.
const MARK_NAME = 'Backfill 2026-12-22';

async function countTimers(filter) {
  const res = await fetch(`${BASE}/rest/v1/followups?select=id&limit=1&${filter}`, {
    headers: { ...H, Prefer: 'count=exact' },
  });
  return Number((res.headers.get('content-range') || '').split('/')[1]);
}
async function allLeads() {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const res = await fetch(`${BASE}/rest/v1/leads?select=id,assigned_agent_id&assigned_agent_id=not.is.null&limit=1000&offset=${off}`, { headers: H });
    const d = await res.json();
    if (!Array.isArray(d)) throw new Error(JSON.stringify(d).slice(0, 200));
    out.push(...d);
    if (d.length < 1000) return out;
  }
}

const before = await countTimers('agent_id=is.null');
const ownedBefore = await countTimers('agent_id=not.is.null');
console.log(`BEFORE timers with no agent: ${before}; with an agent: ${ownedBefore}`);

const leads = await allLeads();
const byAgent = new Map();
for (const l of leads) {
  const a = String(l.assigned_agent_id);
  if (!byAgent.has(a)) byAgent.set(a, []);
  byAgent.get(a).push(String(l.id));
}
console.log(`leads with an advisor: ${leads.length} across ${byAgent.size} advisor(s)`);

// plan first, read-only
const plan = {};
let planned = 0;
for (const [agent, leadIds] of byAgent) {
  let n = 0;
  for (let i = 0; i < leadIds.length; i += 40) {
    const chunk = leadIds.slice(i, i + 40).map((x) => `"${x}"`).join(',');
    n += await countTimers(`lead_id=in.(${encodeURIComponent(chunk)})&agent_id=is.null`);
  }
  plan[agent] = n;
  planned += n;
  console.log(`PLAN advisor ${agent}: ${n} timer(s) would take this advisor`);
}
console.log(`PLAN total: ${planned}. Rows that already have an agent are not touched (filter agent_id=is.null).`);

let updated = 0;
const perAgent = {};
if (DRY) {
  console.log('DRY=1: nothing written.');
  for (const [a, n] of Object.entries(plan)) perAgent[a] = n;
  updated = planned;
} else {
  for (const [agent, leadIds] of byAgent) {
    let n = 0;
    for (let i = 0; i < leadIds.length; i += 40) {
      const chunk = leadIds.slice(i, i + 40).map((x) => `"${x}"`).join(',');
      const filter = `lead_id=in.(${encodeURIComponent(chunk)})&agent_id=is.null`;
      const res = await fetch(`${BASE}/rest/v1/followups?${filter}`, {
        method: 'PATCH',
        headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=minimal, count=exact' },
        body: JSON.stringify({ agent_id: agent, assigned_by_name: MARK_NAME }),
      });
      if (!res.ok) {
        console.log(`  PATCH failed for agent ${agent} chunk ${i}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
        continue;
      }
      const got = Number((res.headers.get('content-range') || '').split('/')[1]) || 0;
      n += got;
    }
    perAgent[agent] = n;
    updated += n;
    console.log(`  advisor ${agent}: ${n} timer(s) written`);
  }
}

const after = await countTimers('agent_id=is.null');
const ownedAfter = await countTimers('agent_id=not.is.null');
console.log(`AFTER  timers with no agent: ${after}; with an agent: ${ownedAfter}`);
console.log(JSON.stringify({
  dry_run: DRY,
  planned,
  before_no_agent: before,
  before_with_agent: ownedBefore,
  rows_written: updated,
  per_agent: perAgent,
  after_no_agent: after,
  after_with_agent: ownedAfter,
  check: ownedBefore + updated === ownedAfter,
}, null, 2));
